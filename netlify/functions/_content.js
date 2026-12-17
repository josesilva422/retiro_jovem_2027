// Limpa e valida as informações do site editadas no painel (usado pelo Netlify e pelo server.js).
const MAX_BYTES = 1_500_000;

const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const link = v => { const s = text(v, 500); return /^(https?:\/\/|\/(?!\/))[^\s"'<>]*$/i.test(s) ? s : ''; };
// Imagem: link, arquivo do site ou foto enviada pelo painel (já reduzida no navegador)
const image = v => {
  const s = String(v == null ? '' : v).trim();
  return /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(s) && s.length <= 300_000 ? s : link(s);
};
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []).map(x => x || {});

function sanitizeContent(b) {
  b = b || {};
  const program = list(b.program, 10).map(d => ({
    day: text(d.day, 30), title: text(d.title, 60),
    items: list(d.items, 30).map(i => ({ time: text(i.time, 20), name: text(i.name, 100), desc: text(i.desc, 200) })).filter(i => i.name || i.time)
  })).filter(d => d.day);
  if (!program.length) return { error: 'A programação precisa de pelo menos um dia (preencha o campo "Dia").' };

  const lineup = list(b.lineup, 24).map(a => ({ name: text(a.name, 60), role: text(a.role, 60), photo: image(a.photo) })).filter(a => a.name);
  const news = list(b.news, 20).map(n => ({ date: /^\d{4}-\d{2}-\d{2}$/.test(n.date) ? n.date : new Date().toISOString().slice(0, 10), tag: text(n.tag, 30), title: text(n.title, 100), text: text(n.text, 600) })).filter(n => n.title);
  const photos = list(b.photos, 6).map(p => ({ src: image(p.src), alt: text(p.alt, 100) })).filter(p => p.src);

  const l = b.local || {};
  if (l.mapUrl && !link(l.mapUrl)) return { error: 'O link do mapa precisa começar com https://' };
  if (b.photosLink && !link(b.photosLink)) return { error: 'O link do álbum precisa começar com https://' };

  const value = { program, lineup, local: { name: text(l.name, 100), address: text(l.address, 200), mapUrl: link(l.mapUrl) }, news, photosLink: link(b.photosLink), photos };
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) return { error: 'As fotos ficaram grandes demais. Remova algumas ou use links.' };
  return { value };
}

module.exports = { sanitizeContent, MAX_BYTES };
