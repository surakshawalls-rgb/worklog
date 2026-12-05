import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const appSessionSecret = Deno.env.get("APP_SESSION_SECRET")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const db = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type SessionClaims = {
  sub: string;
  role: string;
  exp: number;
};

type EmployeeRow = {
  id: number;
  name: string;
  user_id: number | null;
  joining_date: string;
};

type AdminRow = {
  id: number;
};

type DeviceRow = {
  user_id: number;
  fcm_token: string;
};

let cachedFcmToken: string | null = null;
let cachedFcmTokenExpiresAt = 0;

function getFcmServiceAccountJson(): string | undefined {
  return Deno.env.get("FCM_SERVICE_ACCOUNT_JSON") ??
    Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON");
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function sign(value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSessionSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)),
  );
}

async function verifySession(token: string): Promise<SessionClaims | null> {
  if (!appSessionSecret || appSessionSecret.length < 32) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  let expected: Uint8Array;
  let actual: Uint8Array;
  let claims: SessionClaims;

  try {
    expected = await sign(`${parts[0]}.${parts[1]}`);
    actual = base64UrlDecode(parts[2]);
    claims = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(parts[1])),
    ) as SessionClaims;
  } catch {
    return null;
  }

  if (expected.length !== actual.length) return null;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= expected[index] ^ actual[index];
  }

  if (
    difference !== 0 ||
    (claims.role !== "admin" && claims.role !== "employee") ||
    !claims.sub ||
    claims.exp <= Math.floor(Date.now() / 1000)
  ) {
    return null;
  }

  return claims;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function indiaTimeParts(date: Date): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const encoded = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");
  const binary = atob(encoded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return buffer;
}

async function getFcmAccessToken(): Promise<string> {
  if (cachedFcmToken && Date.now() < cachedFcmTokenExpiresAt) {
    return cachedFcmToken;
  }

  const rawAccount = getFcmServiceAccountJson();
  if (!rawAccount) throw new Error("FCM service account is not configured.");

  const account = JSON.parse(rawAccount) as {
    client_email: string;
    private_key: string;
    project_id: string;
  };
  if (!account.client_email || !account.private_key || !account.project_id) {
    throw new Error("FCM service account is incomplete.");
  }

  const now = Math.floor(Date.now() / 1000);
  const unsignedToken = [
    base64UrlEncode(
      new TextEncoder().encode(
        JSON.stringify({ alg: "RS256", typ: "JWT" }),
      ),
    ),
    base64UrlEncode(
      new TextEncoder().encode(
        JSON.stringify({
          iss: account.client_email,
          scope: "https://www.googleapis.com/auth/firebase.messaging",
          aud: "https://oauth2.googleapis.com/token",
          iat: now,
          exp: now + 3600,
        }),
      ),
    ),
  ].join(".");

  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      privateKey,
      new TextEncoder().encode(unsignedToken),
    ),
  );
  const assertion = `${unsignedToken}.${base64UrlEncode(signature)}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) {
    throw new Error(`FCM authorization failed (${response.status}).`);
  }

  const result = await response.json() as {
    access_token: string;
    expires_in: number;
  };
  cachedFcmToken = result.access_token;
  cachedFcmTokenExpiresAt = Date.now() +
    Math.max(result.expires_in - 60, 60) * 1000;
  return result.access_token;
}

async function sendReminderPush(
  device: DeviceRow,
  employee: EmployeeRow,
  date: string,
  slot: number,
  actionToken: string,
): Promise<void> {
  const rawAccount = getFcmServiceAccountJson();
  if (!rawAccount) throw new Error("FCM service account is not configured.");

  const account = JSON.parse(rawAccount) as { project_id: string };
  const accessToken = await getFcmAccessToken();
  const message = {
    message: {
      token: device.fcm_token,
      data: {
        kind: "attendance_reminder",
        title: "Attendance not marked",
        body: `${employee.name} has not submitted attendance for today.`,
        employee_name: employee.name,
        employee_id: String(employee.id),
        attendance_date: date,
        reminder_slot: String(slot),
        full_day_token: actionToken,
        half_day_token: actionToken,
        supabase_anon_key: anonKey,
      },
      android: {
        priority: "HIGH",
        ttl: "10800s",
      },
    },
  };

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
    },
  );
  if (!response.ok) {
    throw new Error(`FCM delivery failed (${response.status}).`);
  }
}

async function registerDevice(
  request: Request,
  body: Record<string, unknown>,
): Promise<Response> {
  const authorization = request.headers.get("authorization") ?? "";
  const session = await verifySession(
    authorization.startsWith("Bearer ") ? authorization.slice(7) : "",
  );
  if (!session || session.role !== "admin") {
    return jsonResponse({ error: "Admin session is invalid." }, 401);
  }

  const token = typeof body["token"] === "string" ? body["token"].trim() : "";
  if (token.length < 32 || token.length > 4096) {
    return jsonResponse({ error: "FCM device token is invalid." }, 400);
  }

  const userId = Number(session.sub);
  const { data: admin, error: adminError } = await db
    .from("users")
    .select("id")
    .eq("id", userId)
    .eq("role", "admin")
    .eq("is_active", true)
    .maybeSingle();
  if (adminError) throw adminError;
  if (!admin) {
    return jsonResponse({ error: "Active admin account not found." }, 403);
  }

  const { error } = await db
    .from("attendance_reminder_devices")
    .upsert(
      {
        user_id: userId,
        fcm_token: token,
        platform: "android",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "fcm_token" },
    );
  if (error) throw error;

  return jsonResponse({ registered: true });
}

async function unregisterDevice(
  request: Request,
  body: Record<string, unknown>,
): Promise<Response> {
  const authorization = request.headers.get("authorization") ?? "";
  const session = await verifySession(
    authorization.startsWith("Bearer ") ? authorization.slice(7) : "",
  );
  if (!session) return jsonResponse({ error: "Session is invalid." }, 401);

  const token = typeof body["token"] === "string" ? body["token"].trim() : "";
  if (token.length < 32 || token.length > 4096) {
    return jsonResponse({ error: "FCM device token is invalid." }, 400);
  }

  const { data: user, error: userError } = await db
    .from("users")
    .select("id")
    .eq("id", Number(session.sub))
    .eq("is_active", true)
    .maybeSingle();
  if (userError) throw userError;
  if (!user) return jsonResponse({ error: "Active account not found." }, 403);

  const { error } = await db
    .from("attendance_reminder_devices")
    .delete()
    .eq("fcm_token", token);
  if (error) throw error;

  return jsonResponse({ unregistered: true });
}

async function runReminders(request: Request): Promise<Response> {
  const expectedSecret = Deno.env.get("ATTENDANCE_REMINDER_CRON_SECRET") ?? "";
  const suppliedSecret = request.headers.get("x-cron-secret") ?? "";
  if (
    !expectedSecret ||
    expectedSecret.length < 32 ||
    suppliedSecret.length !== expectedSecret.length
  ) {
    return jsonResponse({ error: "Unauthorized scheduler request." }, 401);
  }

  let difference = 0;
  for (let index = 0; index < expectedSecret.length; index++) {
    difference |= expectedSecret.charCodeAt(index) ^
      suppliedSecret.charCodeAt(index);
  }
  if (difference !== 0) {
    return jsonResponse({ error: "Unauthorized scheduler request." }, 401);
  }

  const parts = indiaTimeParts(new Date());
  const hour = Number(parts["hour"]);
  const minute = Number(parts["minute"]);
  if (hour < 18 || hour > 22 || minute > 10) {
    return jsonResponse({
      skipped: true,
      reason: "Outside reminder schedule.",
    });
  }

  const reminderDate = `${parts["year"]}-${parts["month"]}-${parts["day"]}`;
  const { error: cleanupError } = await db
    .from("attendance_reminder_actions")
    .delete()
    .lt("expires_at", new Date().toISOString());
  if (cleanupError) throw cleanupError;

  const employees: EmployeeRow[] = [];
  for (let offset = 0;; offset += 1000) {
    const { data, error } = await db
      .from("attendance_employees")
      .select("id, name, user_id, joining_date")
      .eq("status", "active")
      .lte("joining_date", reminderDate)
      .order("name")
      .range(offset, offset + 999);
    if (error) throw error;
    employees.push(...(data as EmployeeRow[] ?? []));
    if ((data?.length ?? 0) < 1000) break;
  }

  const { data: admins, error: adminsError } = await db
    .from("users")
    .select("id")
    .eq("role", "admin")
    .eq("is_active", true);
  if (adminsError) throw adminsError;
  if (!employees.length || !admins?.length) {
    return jsonResponse({
      reminders: 0,
      reason: "No eligible employees or admins.",
    });
  }

  const adminIds = admins.map((admin: AdminRow) => Number(admin.id));
  const { data: devices, error: devicesError } = await db
    .from("attendance_reminder_devices")
    .select("user_id, fcm_token")
    .in("user_id", adminIds);
  if (devicesError) throw devicesError;
  if (
    devices?.length && (!anonKey || !getFcmServiceAccountJson())
  ) {
    throw new Error("FCM credentials are not configured.");
  }

  const markedEmployeeIds = new Set<number>();
  for (let offset = 0;; offset += 1000) {
    const { data, error } = await db
      .from("attendance_records")
      .select("employee_id")
      .eq("attendance_date", reminderDate)
      .range(offset, offset + 999);
    if (error) throw error;
    for (const record of data ?? []) {
      markedEmployeeIds.add(Number(record.employee_id));
    }
    if ((data?.length ?? 0) < 1000) break;
  }
  const missingEmployees = employees.filter(
    (employee) => !markedEmployeeIds.has(Number(employee.id)),
  );

  const expiresAt = new Date(`${reminderDate}T23:59:59+05:30`).toISOString();
  let sent = 0;
  let created = 0;

  for (const adminId of adminIds) {
    const adminDevices = (devices as DeviceRow[] | null ?? []).filter(
      (device) => Number(device.user_id) === adminId,
    );

    for (const employee of missingEmployees) {
      const actionToken = crypto.randomUUID();
      const { data: actionRows, error: actionError } = await db
        .from("attendance_reminder_actions")
        .upsert(
          {
            action_token: actionToken,
            admin_user_id: adminId,
            employee_id: employee.id,
            attendance_date: reminderDate,
            reminder_slot: hour,
            expires_at: expiresAt,
          },
          {
            onConflict:
              "admin_user_id,employee_id,attendance_date,reminder_slot",
            ignoreDuplicates: true,
          },
        )
        .select("action_token");
      if (actionError) throw actionError;
      if (!actionRows?.length) continue;

      const { error: notificationError } = await db
        .from("notifications")
        .insert({
          user_id: adminId,
          title: "Attendance not marked",
          message:
            `${employee.name} has not submitted attendance for ${reminderDate}.`,
          type: "attendance",
          action: "attendance",
          entity_id: employee.id,
        });
      if (notificationError) throw notificationError;
      created++;

      for (const device of adminDevices) {
        try {
          await sendReminderPush(
            device,
            employee,
            reminderDate,
            hour,
            actionToken,
          );
          sent++;
        } catch (error) {
          console.error("Attendance reminder push failed:", error);
        }
      }
    }
  }

  return jsonResponse({
    reminders: created,
    pushes_sent: sent,
    date: reminderDate,
    slot: hour,
  });
}

async function submitAction(body: Record<string, unknown>): Promise<Response> {
  const token = typeof body["action_token"] === "string"
    ? body["action_token"]
    : "";
  const type = body["attendance_type"];
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(token) ||
    (type !== "full_day" && type !== "half_day")
  ) {
    return jsonResponse({ error: "Invalid attendance action." }, 400);
  }

  const { data, error } = await db.rpc("submit_attendance_reminder_action", {
    p_action_token: token,
    p_attendance_type: type,
  });
  if (error) {
    const message = error.message ||
      "Attendance action could not be completed.";
    if (message.includes("ATTENDANCE_ALREADY_EXISTS")) {
      return jsonResponse({
        error: "Attendance has already been submitted for today.",
      }, 409);
    }
    if (message.includes("EXPIRED") || message.includes("ALREADY_USED")) {
      return jsonResponse({
        error: "This reminder has expired or has already been used.",
      }, 410);
    }
    if (message.includes("EMPLOYEE_INACTIVE")) {
      return jsonResponse({ error: "This employee is no longer active." }, 409);
    }
    return jsonResponse({
      error: "Attendance could not be submitted. Open the app and try again.",
    }, 400);
  }

  return jsonResponse({ submitted: true, ...data });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  try {
    const body = await request.json() as Record<string, unknown>;
    switch (body["action"]) {
      case "register-device":
        return await registerDevice(request, body);
      case "unregister-device":
        return await unregisterDevice(request, body);
      case "run-reminders":
        return await runReminders(request);
      case "submit-action":
        return await submitAction(body);
      default:
        return jsonResponse({ error: "Unsupported action." }, 400);
    }
  } catch (error) {
    console.error("Attendance reminders request failed:", error);
    return jsonResponse({ error: "Attendance reminder request failed." }, 500);
  }
});
