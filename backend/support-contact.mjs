const simpleEmail = /^[A-Za-z0-9_+-]+(?:\.[A-Za-z0-9_+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const escapeHtml = value => value.replace(/[&<>"']/g, character =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character]);

export function readSupportContact(env) {
  const name = env.THUMBNAIL_PUBLIC_OPERATOR?.trim();
  const email = env.THUMBNAIL_SUPPORT_EMAIL?.trim();
  if (!name || name.length > 120 || /[\r\n\u0000-\u001f\u007f]/u.test(name)) return null;
  if (!email || email.length > 254 || email.indexOf('@') > 64 || !simpleEmail.test(email)) return null;
  return {name, email};
}

export function renderSupportContact(html, contact, language) {
  if (!contact) return html;
  const name = escapeHtml(contact.name);
  const email = escapeHtml(contact.email);
  const recipient = escapeHtml(contact.email.replaceAll('+', '%2B'));
  const operator = language === 'en' ? 'Operated by' : '運営者';
  const markup = `<p><a href="mailto:${recipient}">${email}</a></p><p>${operator} <strong>${name}</strong></p>`;
  return html.replace(/<p data-support-contact>[^<]*<\/p>/, () => markup);
}
