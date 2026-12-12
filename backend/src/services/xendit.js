import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';

// Calls verified against https://docs.xendit.co/apidocs/create-payment-request and /get-payment-request.
const API_VERSION = '2024-11-11';

const notConfigured = () => new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'Online payment is not available right now.');

export function createXenditClient({ secretKey, baseUrl, fetchImpl = fetch }) {
  async function call(method, path, body) {
    if (!secretKey) throw notConfigured();
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          // The docs say "basic" auth without the layout; Xendit's convention is the secret key as username, empty password.
          Authorization: `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`,
          'api-version': API_VERSION,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      logger.error({ err: error.message, path }, 'Xendit request failed');
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider could not be reached. Please try again.');
    }
    const text = await response.text();
    const json = text ? JSON.parse(text) : {};
    if (!response.ok) {
      // Log the provider's error code, never the keys or the request headers.
      logger.error({ status: response.status, code: json.error_code, path }, 'Xendit rejected a request');
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment provider refused the request. Please try again.');
    }
    return json;
  }

  return {
    // Amounts: the docs' PHP examples use decimals (10000.01), read as pesos. Confirm in the sandbox before going live.
    async createPaymentRequest({ referenceId, amountCentavos, channelCode, successUrl, failureUrl, description }) {
      const result = await call('POST', '/v3/payment_requests', {
        reference_id: referenceId,
        type: 'PAY',
        country: 'PH',
        currency: 'PHP',
        request_amount: amountCentavos / 100,
        capture_method: 'AUTOMATIC',
        channel_code: channelCode,
        channel_properties: { success_return_url: successUrl, failure_return_url: failureUrl },
        description,
      });
      const redirect = (result.actions ?? []).find((action) => action.type === 'REDIRECT_CUSTOMER');
      return { paymentRequestId: result.payment_request_id, status: result.status, checkoutUrl: redirect?.value ?? null };
    },

    // POST /v3/refunds (docs.xendit.co/apidocs/create-a-refund): payment_id is the py-... id, not the pr-... id.
    async createRefund({ referenceId, paymentId, amountCentavos, reason }) {
      const result = await call('POST', '/v3/refunds', {
        reference_id: referenceId, payment_id: paymentId, amount: amountCentavos / 100, reason,
      });
      return { refundId: result.refund_id, status: result.status, failureCode: result.failure_code ?? null };
    },

    // The server asks Xendit for the real status instead of trusting a webhook body.
    async getPaymentRequest(paymentRequestId) {
      const result = await call('GET', `/v3/payment_requests/${encodeURIComponent(paymentRequestId)}`);
      return { status: result.status, latestPaymentId: result.latest_payment_id ?? null, failureCode: result.failure_code ?? null };
    },
  };
}

export function createXenditFromEnv() {
  return {
    client: createXenditClient({ secretKey: env.XENDIT_SECRET_KEY, baseUrl: env.XENDIT_BASE_URL }),
    webhookToken: env.XENDIT_WEBHOOK_TOKEN,
    successUrl: env.PAYMENT_SUCCESS_URL,
    failureUrl: env.PAYMENT_FAILURE_URL,
  };
}
