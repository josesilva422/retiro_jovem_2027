const { getConfig, json } = require('./_shared');

exports.handler = async () => {
  const { pix, capacity, leaderDiscountPercent, ...pub } = await getConfig();   // o limite de vagas não é público
  return json(200, { ...pub, pixKey: pix.key, pixHolder: pix.holder }, { 'Cache-Control': 'public, max-age=30' });
};
