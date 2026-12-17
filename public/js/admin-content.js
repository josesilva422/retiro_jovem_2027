// Editor das informações do site (aba "Informações do site" em Configurações).
// Usa $, esc, api e toast do painel; o conteúdo original vem de content.js.
(() => {
  let ED = null;
  const box = () => $('#ctBody'), msg = t => { $('#ctmsg').textContent = t || ''; };
  const clone = o => JSON.parse(JSON.stringify(o));
  const pick = c => ({ program: c.program || [], lineup: c.lineup || [], local: { name: '', address: '', mapUrl: '', ...(c.local || {}) }, news: c.news || [], photosLink: c.photosLink || '', photos: c.photos || [] });
  const at = path => path.split('.').reduce((o, k) => o[k], ED);

  const field = (path, label, opts = {}) => {
    const v = at(path) || '';
    const input = opts.area ? `<textarea data-path="${path}" rows="3">${esc(v)}</textarea>` : `<input data-path="${path}" type="${opts.type || 'text'}" value="${esc(v)}" placeholder="${esc(opts.ph || '')}">`;
    return `<label class="cf">${esc(label)}${input}</label>`;
  };
  const del = (path, label) => `<button type="button" class="btn danger xs" data-del="${path}">${label || 'Remover'}</button>`;
  const add = (path, label) => `<button type="button" class="btn light xs" data-add="${path}">+ ${label}</button>`;
  const photo = (path, label) => {
    const v = at(path) || '', data = v.startsWith('data:');
    return `<div class="ct-photo">${v ? `<img src="${esc(v)}" alt="">` : ''}<label class="cf">${esc(label)}<input type="file" accept="image/*" data-file="${path}"></label>
      ${data ? `<small>Foto enviada. ${del(path, 'Trocar/remover')}</small>` : field(path, 'ou link da imagem', { ph: 'https://...' })}</div>`;
  };
  const section = (key, title, html) => `<details class="ct-sec" data-sec="${key}"><summary>${title}</summary><div class="ct-in">${html}</div></details>`;

  function draw() {
    const open = [...box().querySelectorAll('details[open]')].map(d => d.dataset.sec);
    const program = ED.program.map((d, i) => `<div class="ct-card">
      <div class="ct-2">${field(`program.${i}.day`, 'Dia', { ph: 'Sex · 05/02' })}${field(`program.${i}.title`, 'Tema do dia')}</div>
      ${d.items.map((_, j) => `<div class="ct-item"><div class="ct-2">${field(`program.${i}.items.${j}.time`, 'Horário')}${field(`program.${i}.items.${j}.name`, 'Atividade')}</div>${field(`program.${i}.items.${j}.desc`, 'Detalhe (opcional)')}${del(`program.${i}.items.${j}`, 'Remover atividade')}</div>`).join('')}
      <div class="ct-acts">${add(`program.${i}.items`, 'Atividade')}${del(`program.${i}`, 'Remover dia')}</div></div>`).join('') + add('program', 'Dia');
    const lineup = ED.lineup.map((_, i) => `<div class="ct-card"><div class="ct-2">${field(`lineup.${i}.name`, 'Nome')}${field(`lineup.${i}.role`, 'Função', { ph: 'Ministrador, banda...' })}</div>${photo(`lineup.${i}.photo`, 'Foto')}${del(`lineup.${i}`)}</div>`).join('') + add('lineup', 'Pessoa ou banda') + '<small class="uhint">Sem ninguém cadastrado, o site mostra "Em breve".</small>';
    const local = `<div class="ct-card">${field('local.name', 'Nome do local')}${field('local.address', 'Endereço ou orientação')}${field('local.mapUrl', 'Link do Google Maps')}</div>`;
    const news = add('news', 'Novidade') + ED.news.map((_, i) => `<div class="ct-card"><div class="ct-2">${field(`news.${i}.date`, 'Data', { type: 'date' })}${field(`news.${i}.tag`, 'Etiqueta', { ph: 'Anúncio' })}</div>${field(`news.${i}.title`, 'Título')}${field(`news.${i}.text`, 'Texto', { area: true })}${del(`news.${i}`)}</div>`).join('');
    const photos = `<div class="ct-card">${field('photosLink', 'Link do álbum completo (Drive, Google Fotos)')}</div>` + ED.photos.map((_, i) => `<div class="ct-card">${photo(`photos.${i}.src`, 'Foto')}${field(`photos.${i}.alt`, 'Legenda')}${del(`photos.${i}`)}</div>`).join('') + (ED.photos.length < 6 ? add('photos', 'Foto em destaque') : '');
    box().innerHTML = section('program', 'Programação', program) + section('lineup', 'Line-up', lineup) + section('local', 'Local', local) + section('news', 'Novidades', news) + section('photos', 'Fotos', photos);
    open.forEach(k => { const d = box().querySelector(`[data-sec="${k}"]`); if (d) d.open = true; });
  }

  async function load() {
    ED = null; msg(''); box().innerHTML = '<small>Carregando...</small>';
    const r = await api('/api/admin/content'); const j = await r.json().catch(() => ({}));
    if (!r.ok) { box().innerHTML = '<small>' + esc(j.error || 'Erro ao carregar.') + '</small>'; return; }
    ED = pick(clone(j.content || window.CONTENT));
    box().innerHTML = ''; draw();
  }

  const blank = path => path === 'program' ? { day: '', title: '', items: [] } : path.endsWith('.items') ? { time: '', name: '', desc: '' }
    : path === 'lineup' ? { name: '', role: '', photo: '' } : path === 'photos' ? { src: '', alt: '' }
    : { date: new Date().toLocaleDateString('sv-SE'), tag: 'Anúncio', title: '', text: '' };

  // Reduz a foto no navegador antes de enviar (o site fica leve)
  async function shrink(file, max) {
    const img = await createImageBitmap(file), k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .8);
  }

  $('#ctBody').addEventListener('input', e => {
    const p = e.target.dataset.path; if (!p) return;
    const keys = p.split('.'), last = keys.pop();
    keys.reduce((o, k) => o[k], ED)[last] = e.target.value;
  });
  $('#ctBody').addEventListener('change', async e => {
    const p = e.target.dataset.file; if (!p || !e.target.files[0]) return;
    const keys = p.split('.'), last = keys.pop();
    try { keys.reduce((o, k) => o[k], ED)[last] = await shrink(e.target.files[0], keys[0] === 'lineup' ? 500 : 900); draw(); }
    catch { toast('Não foi possível ler esta imagem.'); }
  });
  $('#ctBody').addEventListener('click', e => {
    const a = e.target.closest('[data-add]'), d = e.target.closest('[data-del]');
    if (a) { const path = a.dataset.add, l = at(path); path === 'news' ? l.unshift(blank(path)) : l.push(blank(path)); draw(); }
    if (d) {
      const keys = d.dataset.del.split('.'), last = keys.pop();
      if (/^\d+$/.test(last)) {
        if (keys.length === 1 && keys[0] === 'program' && !confirm('Remover este dia inteiro?')) return;
        keys.reduce((o, k) => o[k], ED).splice(+last, 1);
      } else keys.reduce((o, k) => o[k], ED)[last] = '';
      draw();
    }
  });

  async function send(body, done) {
    msg(''); $('#ctSave').disabled = true;
    try {
      const r = await api('/api/admin/content', { method: 'POST', body: JSON.stringify(body) }); const j = await r.json().catch(() => ({}));
      if (!r.ok) msg(j.error || 'Erro ao salvar.'); else { toast(done); await load(); msg(done + '. O site atualiza em até 1 minuto.'); }
    } catch { msg('Sem conexão.'); }
    $('#ctSave').disabled = false;
  }
  $('#ctSave').onclick = () => { if (ED) send(ED, 'Informações salvas'); };
  $('#ctReset').onclick = () => { if (confirm('Voltar às informações originais do site? O que você editou aqui será apagado.')) send({ reset: true }, 'Informações originais restauradas'); };

  // Abas: Valores | Informações do site
  function tab(name) {
    $('#tabValores').hidden = name !== 'valores'; $('#tabSite').hidden = name !== 'site';
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    if (name === 'site' && !ED) load();
  }
  document.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => tab(b.dataset.tab); });
  $('#cfgBtn').addEventListener('click', () => { ED = null; tab('valores'); });
})();
