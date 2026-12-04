# SURAKSHA HUB — Attendance & Wage Tracker

This is the standalone Angular frontend for the attendance app. It shares the existing Sync Point Supabase project and uses the same `public.users` custom authentication.

## One-time database setup

Run [008_attendance_maintenance.sql](../SurakshaChat/Sync%20Point/syncpoint/supabase/migrations/008_attendance_maintenance.sql) in the Supabase Dashboard SQL Editor after the existing Sync Point migrations. The migration creates employee, attendance, payment, and FIFO allocation tables, plus transactional payment and reversal RPCs. It also marks the existing `pradeep` account as an attendance admin.

To allow payments above wages currently owed to be recorded as employee advances and track employee payouts in firm cash, also run [017_allow_employee_advances.sql](./supabase/migrations/017_allow_employee_advances.sql) and [018_track_employee_payments_in_firm_cash.sql](./supabase/migrations/018_track_employee_payments_in_firm_cash.sql) in the Supabase Dashboard SQL Editor. The latter backfills existing completed employee payments into firm cash; future payments are written to both ledgers atomically. Firm-balance validation still applies.

The app cannot apply DDL remotely because the browser only uses the Supabase anon key. Do not put a service-role key in this frontend.

## Missed-attendance reminders

Migration [019_attendance_reminders.sql](./supabase/migrations/019_attendance_reminders.sql) schedules checks every day at 6:00, 7:00, 8:00, and 9:00 PM IST. Each check sends an Android notification for every active employee who has not submitted attendance for that date. Its Full Day and Half Day actions submit attendance directly and are valid only once, for that employee and date.

Before applying the migration, configure the following Supabase Edge Function secrets:

- `FCM_SERVICE_ACCOUNT_JSON`: Firebase service-account JSON with Firebase Cloud Messaging permission.
- `ATTENDANCE_REMINDER_CRON_SECRET`: a randomly generated secret of at least 32 characters.
- `APP_SESSION_SECRET`: the same secret used by `partner-finance-passbook`.

In Supabase Vault, add `attendance_reminders_function_url` (the project's Supabase URL), `attendance_reminders_anon_key` (the project's public anon key), and `attendance_reminders_cron_secret` (the same value as the Edge Function secret). Then deploy `attendance-reminders` and apply migration 019. Existing administrators must open the updated Android app once, sign in, and allow notifications so their FCM device tokens are registered for these reminders.

## Android app icon

`assets/icon-only.png`, `assets/icon-foreground.png`, and `assets/icon-background.png` are the Android launcher icon sources. After changing them, regenerate the native Android icon resources with `npx --yes @capacitor/assets@4.0.0 generate --android --assetPath assets`. The separate `public/worklog-icon.png` is used by the web app and does not automatically update Android's launcher icon.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.0.1.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Business rules implemented

- Attendance starts as pending and only approved records earn money.
- Full day, half day, and leave use the historical rate stored on each record.
- Payments are allocated FIFO against outstanding earnings in one database transaction; any remainder is recorded as an employee advance. Employee payments are also recorded as firm-cash outflows.
- Payment history is preserved; reversal marks a payment reversed and restores its outstanding amounts.
- Attendance payment status is derived independently from approval status.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
