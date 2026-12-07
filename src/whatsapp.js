/**
 * WhatsApp helpers.
 *
 * The owner stores plain phone numbers (with or without +, spaces or dashes).
 * Anything that looks like a channel URL is kept as-is so existing installs and
 * channel links keep working. Numbers become wa.me links.
 */

// Strips formatting and returns digits only, or '' when the value cannot be a
// usable phone number. A leading 91 is kept (India country code).
function normalisePhone(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const digits = s.replace(/[^\d]/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  return digits;
}

function looksLikeUrl(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

// Turns whatever the owner typed into a clickable link.
function toWhatsappLink(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (looksLikeUrl(raw)) return raw;
  const phone = normalisePhone(raw);
  return phone ? `https://wa.me/${phone}` : '';
}

// Parses the multi-line settings field into a clean list.
// Accepts one number per line, or several separated by commas / semicolons.
function parseWhatsappEntries(raw) {
  return String(raw || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      if (looksLikeUrl(entry)) {
        const label = /wa\.me\/(\d+)/i.exec(entry);
        return {
          raw: entry,
          href: entry,
          kind: 'link',
          label: label ? '+' + label[1] : 'WhatsApp channel'
        };
      }
      const phone = normalisePhone(entry);
      if (!phone) return null;
      return {
        raw: entry,
        href: `https://wa.me/${phone}`,
        kind: 'number',
        label: '+' + phone
      };
    })
    .filter(Boolean);
}

// Everything the owner entered, in the order it should appear: plain numbers
// first (each opens a chat directly), then any channel link.
function whatsappTargets(site) {
  const entries = parseWhatsappEntries(site && site.whatsapp_numbers ? site.whatsapp_numbers : '');
  const link = site && site.whatsapp_url ? String(site.whatsapp_url).trim() : '';
  const targets = entries.filter((e) => e.kind === 'number');
  if (link) targets.push({ href: link, label: 'WhatsApp channel', kind: 'link' });
  return targets;
}

module.exports = {
  normalisePhone,
  looksLikeUrl,
  toWhatsappLink,
  parseWhatsappEntries,
  whatsappTargets
};
