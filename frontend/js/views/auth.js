import { h } from '../dom.js';
import { post, login, ApiError } from '../api.js';
import { field, submitWith, alertBox, toast } from '../ui.js';
import { go } from '../router.js';
import { roleHome } from '../format.js';

const brand = (eyebrow, title) => h('div', { class: 'auth-brand' },
  h('a', { href: '#/menu' }, '← Back to menu'),
  h('p', { class: 'eyebrow' }, eyebrow), h('h1', null, title));

// A fragment, so the brand block and the card sit directly in the full-screen auth layout.
const page = (eyebrow, title, card) => {
  const fragment = document.createDocumentFragment();
  fragment.append(brand(eyebrow, title), card);
  return fragment;
};

function card(intro, form, foot) {
  return h('div', { class: 'auth-card' }, intro && h('p', null, intro), form, foot && h('div', { class: 'auth-foot' }, foot));
}

export function loginView({ query }) {
  const email = field({ id: 'email', label: 'Email', type: 'email', autocomplete: 'email', value: query.email ?? '' });
  const password = field({ id: 'password', label: 'Password', type: 'password', autocomplete: 'current-password' });
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Sign in');
  const form = h('form', {
    class: 'form', novalidate: true,
    async onsubmit(event) {
      event.preventDefault();
      await submitWith({ button, alertBox: alert, fields: { email, password } }, async () => {
        try {
          const user = await login(email.input.value, password.input.value);
          go(user.role === 'customer' && query.next ? query.next : roleHome(user.role));
        } catch (error) {
          if (error instanceof ApiError && error.code === 'EMAIL_NOT_VERIFIED') return go(`#/verify?email=${encodeURIComponent(email.input.value)}`);
          throw error;
        }
      });
    },
  }, email.el, password.el, alert, button);
  return page('Welcome back', 'Sign in', card(null, form, [
    h('a', { href: '#/forgot' }, 'Forgot password?'),
    h('a', { href: '#/register' }, 'Create an account'),
  ]));
}

export function registerView() {
  const fullName = field({ id: 'fullName', label: 'Full name', autocomplete: 'name' });
  const email = field({ id: 'email', label: 'Email', type: 'email', autocomplete: 'email' });
  const mobileNumber = field({ id: 'mobileNumber', label: 'Mobile number', type: 'tel', autocomplete: 'tel', inputmode: 'tel', hint: 'Philippine number, for example 0917 123 4567.' });
  const password = field({ id: 'password', label: 'Password', type: 'password', autocomplete: 'new-password', hint: 'At least 8 characters.' });
  const confirmPassword = field({ id: 'confirmPassword', label: 'Confirm password', type: 'password', autocomplete: 'new-password' });
  const fields = { fullName, email, mobileNumber, password, confirmPassword };
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Create account');
  const form = h('form', {
    class: 'form', novalidate: true,
    async onsubmit(event) {
      event.preventDefault();
      await submitWith({ button, alertBox: alert, fields }, async () => {
        const body = Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.input.value]));
        await post('/auth/register', body, { auth: false });
        go(`#/verify?email=${encodeURIComponent(body.email)}`);
      });
    },
  }, ...Object.values(fields).map((f) => f.el), alert, button);
  return page('New here', 'Create account', card(null, form, [h('span', null, 'Already registered?'), h('a', { href: '#/login' }, 'Sign in')]));
}

export function verifyView({ query }) {
  const email = field({ id: 'email', label: 'Email', type: 'email', autocomplete: 'email', value: query.email ?? '' });
  const code = field({ id: 'code', label: '6-digit code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, cls: 'code-input' });
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Verify email');
  const resend = h('button', {
    class: 'btn btn-ghost', type: 'button',
    async onclick() {
      resend.disabled = true;
      try { await post('/auth/resend-verification', { email: email.input.value }, { auth: false }); toast('New code sent, if the account needs one.'); }
      catch (error) { alert.textContent = error.message; alert.hidden = false; }
      setTimeout(() => { resend.disabled = false; }, 30_000);
    },
  }, 'Send a new code');
  const form = h('form', {
    class: 'form', novalidate: true,
    async onsubmit(event) {
      event.preventDefault();
      await submitWith({ button, alertBox: alert, fields: { email, code } }, async () => {
        await post('/auth/verify-email', { email: email.input.value, code: code.input.value }, { auth: false });
        toast('Email verified. You can sign in now.');
        go(`#/login?email=${encodeURIComponent(email.input.value)}`);
      });
    },
  }, email.el, code.el, alert, button);
  return page('One more step', 'Check your email', card('We sent a 6-digit code to your email. It expires in a few minutes.', form, [resend]));
}

export function forgotView() {
  const email = field({ id: 'email', label: 'Email', type: 'email', autocomplete: 'email' });
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Send reset code');
  const form = h('form', {
    class: 'form', novalidate: true,
    async onsubmit(event) {
      event.preventDefault();
      await submitWith({ button, alertBox: alert, fields: { email } }, async () => {
        await post('/auth/forgot-password', { email: email.input.value }, { auth: false });
        go(`#/reset?email=${encodeURIComponent(email.input.value)}`);
      });
    },
  }, email.el, alert, button);
  return page('Locked out?', 'Reset password', card('Enter your email and we will send a code if an account exists.', form, [h('a', { href: '#/login' }, 'Back to sign in')]));
}

export function resetView({ query }) {
  const email = field({ id: 'email', label: 'Email', type: 'email', autocomplete: 'email', value: query.email ?? '' });
  const code = field({ id: 'code', label: '6-digit code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, cls: 'code-input' });
  const newPassword = field({ id: 'newPassword', label: 'New password', type: 'password', autocomplete: 'new-password', hint: 'At least 8 characters.' });
  const confirmPassword = field({ id: 'confirmPassword', label: 'Confirm new password', type: 'password', autocomplete: 'new-password' });
  const fields = { email, code, newPassword, confirmPassword };
  const alert = alertBox();
  const button = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Change password');
  const form = h('form', {
    class: 'form', novalidate: true,
    async onsubmit(event) {
      event.preventDefault();
      await submitWith({ button, alertBox: alert, fields }, async () => {
        await post('/auth/reset-password', Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.input.value])), { auth: false });
        toast('Password changed. Please sign in.');
        go(`#/login?email=${encodeURIComponent(email.input.value)}`);
      });
    },
  }, ...Object.values(fields).map((f) => f.el), alert, button);
  return page('Almost there', 'New password', card('Enter the code from your email and choose a new password.', form, [h('a', { href: '#/login' }, 'Back to sign in')]));
}
