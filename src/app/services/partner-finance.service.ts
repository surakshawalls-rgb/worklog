import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { NotificationService } from './notification.service';
import { AttendanceService } from './attendance.service';

export type PartnerFinanceTransactionType =
  | 'loan_received'
  | 'expense_paid_by_partner'
  | 'repayment'
  | 'adjustment';

export interface PartnerFinanceTransaction {
  id: string;
  partner_id: string;
  transaction_date: string;
  transaction_month?: string | null;
  transaction_type: PartnerFinanceTransactionType;
  amount: number;
  description?: string | null;
  reference_id?: string | null;
  payment_mode?: string | null;
  created_at: string;
  created_by?: string | null;
}

export interface PartnerFinanceMonthlyLedger {
  partner_id: string;
  partner_name: string;
  share_percentage: number;
  role: string;
  transaction_month: string | null;
  loan_received: number;
  partner_expense: number;
  repayment: number;
  adjustment: number;
  net_change: number;
  opening_balance: number;
  closing_balance: number;
}

@Injectable({
  providedIn: 'root'
})
export class PartnerFinanceService {

  private readonly supabase = inject(SupabaseService);
  private readonly notificationService = inject(NotificationService);

  private readonly attendance = inject(AttendanceService);
  async getPartnerMonthlyLedger(
    month?: string
  ): Promise<PartnerFinanceMonthlyLedger[]> {

    let query = this.supabase.client
      .from('partner_finance_monthly_ledger')
      .select('*')
      .order('partner_name', {
        ascending: true
      });

    if (month) {
      query = query.eq(
        'transaction_month',
        month
      );
    }

    const { data, error } =
      await query;

    if (error) {
      throw error;
    }

    return (data ?? []).map(row => ({
      partner_id: String(row.partner_id),
      partner_name: row.partner_name ?? '',
      share_percentage:
        Number(row.share_percentage ?? 0),
      role: row.role ?? '',
      transaction_month:
        row.transaction_month,

      loan_received:
        Number(row.loan_received ?? 0),

      partner_expense:
        Number(row.partner_expense ?? 0),

      repayment:
        Number(row.repayment ?? 0),

      adjustment:
        Number(row.adjustment ?? 0),

      net_change:
        Number(row.net_change ?? 0),

      opening_balance:
        Number(row.opening_balance ?? 0),

      closing_balance:
        Number(row.closing_balance ?? 0)
    }));
  }

  async getAvailableMonths(): Promise<string[]> {

    const { data, error } =
      await this.supabase.client
        .from('partner_finance_monthly_ledger')
        .select('transaction_month')
        .not(
          'transaction_month',
          'is',
          null
        );

    if (error) {
      throw error;
    }

    return [
      ...new Set(
        (data ?? [])
          .map(row => row.transaction_month)
          .filter(
            (month): month is string =>
              typeof month === 'string' &&
              month.length > 0
          )
      )
    ].sort((a, b) =>
      b.localeCompare(a)
    );
  }

  async getPartnerTransactions(
    partnerId: string
  ): Promise<PartnerFinanceTransaction[]> {
    const token = localStorage.getItem('attendance_maintenance_token');
    if (!token) {
      throw new Error('Your session token is missing. Please log out and sign in again.');
    }

    const { data, error } = await this.supabase.client.functions.invoke(
      'partner-finance-passbook',
      {
        body: { action: 'transactions', partner_id: partnerId },
        headers: { Authorization: `Bearer ${token}` }
      }
    );

    if (error) {
      throw new Error(`Unable to load partner passbook: ${error.message}`);
    }

    if (!data || !Array.isArray(data.data)) {
      throw new Error(data?.error || 'The passbook service returned an invalid response.');
    }

    return data.data.map((row: PartnerFinanceTransaction) => ({
      ...row,
      amount: Number(row.amount ?? 0)
    })) as PartnerFinanceTransaction[];
  }

  async repayPartner(params: {
    partnerId: number;
    amount: number;
    transactionDate: string;
    paymentMode: string;
    description?: string;
  }): Promise<{
    firmBalance: number;
    partnerOutstanding: number;
  }> {

    const { data, error } =
      await this.supabase.client.rpc(
        'repay_partner_from_firm',
        {
          p_partner_id:
            params.partnerId,

          p_amount:
            params.amount,

          p_transaction_date:
            params.transactionDate,

          p_payment_mode:
            params.paymentMode,

          p_description:
            params.description || null,

          p_created_by: this.attendance.getSession()?.id ?? null
        }
      );

    if (error) {
      throw error;
    }

    const row =
      Array.isArray(data)
        ? data[0]
        : data;

    await this.notificationService.notifyFinancialAdmins(
      'Partner repayment recorded',
      'Partner ID: ' + params.partnerId +
      ', amount: ₹' + Number(params.amount).toLocaleString('en-IN') +
      (params.description ? ', note: ' + params.description : '')
    );

    return {
      firmBalance:
        Number(row?.firm_balance ?? 0),

      partnerOutstanding:
        Number(
          row?.partner_outstanding ?? 0
        )
    };
  }

  async recordPartnerPaidFirmExpense(params: {
    partnerId: number;
    category: string;
    amount: number;
    transactionDate: string;
    paymentMode: string;
    description?: string;
  }): Promise<number> {

    const { data, error } =
      await this.supabase.client.rpc(
        'record_partner_paid_firm_expense',
        {
          p_partner_id:
            params.partnerId,

          p_category:
            params.category,

          p_amount:
            params.amount,

          p_transaction_date:
            params.transactionDate,

          p_payment_mode:
            params.paymentMode,

          p_description:
            params.description || null,

          p_created_by: this.attendance.getSession()?.id ?? null
        }
      );

    if (error) {
      throw error;
    }

    const row =
      Array.isArray(data)
        ? data[0]
        : data;

    await this.notificationService.notifyFinancialAdmins(
      'Partner-paid firm expense recorded',
      'Partner ID: ' + params.partnerId +
      ', category: ' + params.category +
      ', amount: ₹' + Number(params.amount).toLocaleString('en-IN') +
      (params.description ? ', note: ' + params.description : '')
    );

    return Number(
      row?.partner_outstanding ?? 0
    );
  }
}


