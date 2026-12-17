// Informações do site editadas no painel. Sem nada salvo, o site usa o public/js/content.js.
const { json, sb } = require('./_shared');

exports.handler = async () => {
  let value = {};
  try {
    const r = await sb('settings?select=value&key=eq.content');
    if (r.ok && r.data && r.data.length) value = r.data[0].value;
  } catch (e) { console.error('content:', e.message); }
  return json(200, value, { 'Cache-Control': 'public, max-age=30' });
};
