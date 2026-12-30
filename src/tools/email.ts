import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest, formatError, textResult, isValidProjectId, invalidProjectIdResult } from '../api.js';

// Dailey Email (pay-at-purchase). On older plans the $10/mo is per ACCOUNT
// (10,000 sends shared across all apps); only the first app runs a Stripe
// Checkout — the customer-api returns { ok, pending:true, checkout_url } that the
// user MUST open to pay before email turns on. The operator/no-Stripe path
// returns { ok, email_enabled:true, from } and provisions immediately.
interface EmailEnableResponse {
  ok?: boolean;
  pending?: boolean;
  checkout_url?: string | null;
  email_enabled?: boolean;
  from?: string;
  project_id?: string;
  key_masked?: string;
  restart_required?: boolean;
  docs_url?: string;
}

interface EmailStatusResponse {
  project_id: string;
  month: string;
  email_enabled: boolean;
  suspended: boolean;
  suspend_reason: string | null;
  from_address: string | null;
  usage: { messages_sent: number; bounced: number; complained: number };
}

export function registerEmailTools(server: McpServer) {
  server.tool(
    'dailey_email_enable',
    'Enable Dailey Email for a project so the app can send from <slug>@send.dailey.cloud. On current plans (Free, Studio, Managed) it turns on immediately and sends come from the account-wide allowance: Studio includes 5,000 a month, Managed 20,000, Free none, and email packs from Billing add more. If the allowance is used up, sends return 402 until the owner adds a pack in Billing; there is no automatic overage. On older plans Dailey Email is $10/mo for the whole account, with 10,000 sends a month shared across all apps: if the account already pays it, another app turns on with no new charge. Otherwise the response is a Stripe Checkout URL (billing owner only): then email is NOT on until that payment completes. After it turns on, redeploy so DAILEY_EMAIL_* env is injected.',
    { project_id: z.string().describe('The project ID') },
    async ({ project_id }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      const res = await apiRequest<EmailEnableResponse>('POST', `/projects/${project_id}/email/enable`, {});
      if (!res.ok) return textResult(formatError(res));
      const d = res.data;
      // Pay-at-purchase: a checkout_url means email is NOT on yet.
      if (d.pending && d.checkout_url) {
        return textResult(
          [
            'Dailey Email is $10/mo for your whole account (10,000 emails a month, shared across all your apps) and requires payment to enable.',
            '',
            '➜ Open this URL to finish enabling email (pay $10/mo):',
            d.checkout_url,
            '',
            'Email turns on automatically once the Stripe Checkout is paid. It is NOT active yet.',
            'After it turns on, redeploy the project (dailey_deploy) to pick up DAILEY_EMAIL_* env.',
          ].join('\n'),
        );
      }
      // Operator / already-on path — provisioned immediately.
      const lines = ['Dailey Email enabled.'];
      if (d.from) lines.push(`From: ${d.from}`);
      if (d.key_masked) lines.push(`Key:  ${d.key_masked}`);
      lines.push('');
      lines.push('Redeploy the project (dailey_deploy) to pick up the DAILEY_EMAIL_* env vars.');
      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_email_disable',
    'Disable Dailey Email for one project. Other projects on the account keep sending. On older plans the $10/mo covers the whole account and ends only when the last project using email is disabled. Also revokes the email key, and removes the DAILEY_EMAIL_* env vars. Billing-owner-only (a manager acting-as a managed account is denied).',
    { project_id: z.string().describe('The project ID') },
    async ({ project_id }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      const res = await apiRequest<{ ok: boolean; email_enabled: boolean; account_email_active?: boolean; other_email_apps?: number | null; billing_removal_failed?: boolean }>('DELETE', `/projects/${project_id}/email/enable`);
      if (!res.ok) return textResult(formatError(res));
      const billing = res.data.billing_removal_failed
        ? ' The $10/mo email charge could not be confirmed as ended. Run this again, or contact Dailey support.'
        : res.data.account_email_active === true
        ? ' Email stays on for the other projects on this account, so any $10/mo email charge continues.'
        : res.data.account_email_active === false
          ? ' No other project uses email, so any $10/mo email charge was ended.'
          : '';
      return textResult(`Dailey Email disabled for this project. Its DAILEY_EMAIL_* env vars were removed.${billing}`);
    },
  );

  server.tool(
    'dailey_email_status',
    'Show Dailey Email status for a project: whether email is enabled, the From address (<slug>@send.dailey.cloud), any suspension, and current-month usage (messages sent, bounced, complained).',
    { project_id: z.string().describe('The project ID') },
    async ({ project_id }) => {
      if (!isValidProjectId(project_id)) return invalidProjectIdResult(project_id);
      const res = await apiRequest<EmailStatusResponse>('GET', `/projects/${project_id}/email`);
      if (!res.ok) return textResult(formatError(res));
      const d = res.data;
      const lines = [
        `Dailey Email — ${d.project_id}`,
        `Enabled:   ${d.email_enabled ? 'yes' : 'no'}`,
        `From:      ${d.from_address || '(not set)'}`,
      ];
      if (d.suspended) lines.push(`Suspended: yes${d.suspend_reason ? ` (${d.suspend_reason})` : ''}`);
      lines.push('');
      lines.push(`Usage (${d.month}):`);
      lines.push(`  messages_sent: ${d.usage?.messages_sent ?? 0}`);
      lines.push(`  bounced:       ${d.usage?.bounced ?? 0}`);
      lines.push(`  complained:    ${d.usage?.complained ?? 0}`);
      if (!d.email_enabled) {
        lines.push('');
        lines.push('Email is off for this project. Enable with dailey_email_enable. On older plans the first app opens a $10/mo Stripe Checkout; if the account already pays for email, there is no new charge.');
      }
      return textResult(lines.join('\n'));
    },
  );
}
