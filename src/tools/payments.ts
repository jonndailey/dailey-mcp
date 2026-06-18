import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest, formatError, textResult } from '../api.js';

// Stripe Connect status as returned by GET /stripe/connect/status. When the
// account isn't connected the server returns just { connected: false }.
interface ConnectStatusResponse {
  connected: boolean;
  account_id?: string;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
}

interface OnboardResponse {
  url: string;
}

// POST /projects/:id/payment-keys returns the raw token ONCE — it is never
// recoverable afterward (only token_prefix is stored). We surface it a single
// time here and never anywhere else.
interface PaymentKeyResponse {
  token: string;
  token_prefix: string;
  name: string;
}

interface CreateProductResponse {
  product_id: string;
  price_id: string;
}

export function registerPaymentsTools(server: McpServer) {
  server.tool(
    'dailey_payments_status',
    'Check Stripe Connect payments status for the authenticated account. Reports whether a connected Stripe account exists and whether it is ready to take payments (charges enabled, payouts enabled, onboarding details submitted). If not connected, run dailey_payments_connect first.',
    {},
    async () => {
      const res = await apiRequest<ConnectStatusResponse>('GET', '/stripe/connect/status');
      if (!res.ok) return textResult(formatError(res));

      const s = res.data;
      if (!s.connected) {
        return textResult(
          [
            'Payments status',
            '─'.repeat(40),
            'Connected: no',
            '',
            'No Stripe account yet. Run dailey_payments_connect to start onboarding.',
          ].join('\n'),
        );
      }

      const ready = Boolean(s.charges_enabled && s.details_submitted);
      const lines = [
        'Payments status',
        '─'.repeat(40),
        'Connected:        yes',
        `Account:          ${s.account_id || '-'}`,
        `Ready (charges):  ${s.charges_enabled ? 'yes' : 'no'}`,
        `Payouts enabled:  ${s.payouts_enabled ? 'yes' : 'no'}`,
        `Details submitted:${s.details_submitted ? ' yes' : ' no'}`,
        '',
        ready
          ? 'Ready to take payments.'
          : 'Onboarding incomplete — run dailey_payments_connect to finish.',
      ];
      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_payments_connect',
    'Start (or resume) Stripe Connect onboarding for the authenticated account. Returns a hosted Stripe onboarding URL for the user to open in a browser and complete. Safe to call repeatedly — it reuses the existing connected account and just mints a fresh onboarding link. After the user finishes, call dailey_payments_status to confirm the account is ready.',
    {},
    async () => {
      const res = await apiRequest<OnboardResponse>('POST', '/stripe/connect/onboard');
      if (!res.ok) return textResult(formatError(res));

      const lines = [
        'Stripe onboarding link',
        '─'.repeat(40),
        `Open this URL to connect/finish Stripe: ${res.data.url}`,
        '',
        'After completing onboarding, call dailey_payments_status to confirm the account is ready.',
      ];
      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_payments_create_key',
    'Mint a per-project payment key (a `dospay_` token) for a project. This is the credential the app uses to call the payments checkout endpoint. The raw key is returned ONCE here and is NEVER recoverable afterward — copy it now and store it securely (e.g. as an app env var). Listing keys later shows only a masked prefix.',
    {
      project_id: z.string().describe('The project ID (or name) to mint the payment key for'),
    },
    async ({ project_id }) => {
      const res = await apiRequest<PaymentKeyResponse>(
        'POST',
        `/projects/${project_id}/payment-keys`,
      );
      if (!res.ok) return textResult(formatError(res));

      const d = res.data;
      const lines = [
        'Payment key created',
        '─'.repeat(40),
        `Name:   ${d.name}`,
        `Prefix: ${d.token_prefix}`,
        '',
        '⚠  Shown ONCE — not recoverable. Copy it now:',
        d.token,
        '',
        'Store it as an app secret (env var). To rotate, mint a new key and revoke the old one in the dashboard.',
      ];
      return textResult(lines.join('\n'));
    },
  );

  server.tool(
    'dailey_payments_create_product',
    'Create a product with a price in the seller\'s connected Stripe account. Returns the Stripe product_id and price_id. Use the price_id in checkout line items. For a subscription, pass recurring_interval (e.g. "month" or "year"); omit it for a one-time price. Requires a connected Stripe account (run dailey_payments_status / dailey_payments_connect first).',
    {
      name: z.string().describe('Product name'),
      amount: z.number().int().min(0).describe('Price in the smallest currency unit (integer cents, e.g. 1999 = $19.99)'),
      currency: z.string().optional().describe('ISO currency code (default "usd")'),
      recurring_interval: z
        .string()
        .optional()
        .describe('For subscriptions, the billing interval (e.g. "month", "year"). Omit for a one-time price.'),
    },
    async ({ name, amount, currency, recurring_interval }) => {
      const body: Record<string, unknown> = { name, amount };
      if (currency !== undefined) body.currency = currency;
      if (recurring_interval !== undefined) body.recurring_interval = recurring_interval;

      const res = await apiRequest<CreateProductResponse>('POST', '/payments/products', body);
      if (!res.ok) return textResult(formatError(res));

      const d = res.data;
      const lines = [
        'Product created',
        '─'.repeat(40),
        `Product ID: ${d.product_id}`,
        `Price ID:   ${d.price_id}`,
        '',
        'Use the Price ID in checkout line items (e.g. { price: "' + d.price_id + '", quantity: 1 }).',
      ];
      return textResult(lines.join('\n'));
    },
  );
}
