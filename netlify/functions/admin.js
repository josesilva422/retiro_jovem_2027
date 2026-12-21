const { loadConfig, getConfig, settingsOverrides, dropSettingsCache, loadPricing, json, parseBody, sb, checkAdmin, adminLogin, adminRefresh, authConfigured, authAdmin, isAdminUser, pinned } = require('./_shared');
const { sanitizeContent, MAX_BYTES } = require('./_content');

const toApi = r => ({ id: r.id, protocol: r.protocol, status: r.status, createdAt: r.created_at, participants: r.participants, payment: r.payment, info: r.info || null });

// Colunas extras do CSV: saúde por participante; emergência, autorização e imagem só na linha do responsável
function infoCols(r, p, first) {
  const i = r.info || {}, h = p.health || (first && i.health) || null;
  const t = k => (h && h[k] && h[k].has ? h[k].text : '');
  const em = first && i.emergency ? i.emergency.name + (i.emergency.relation ? ' (' + i.emergency.relation + ')' : '') : '';
  return [em, first && i.emergency ? i.emergency.phone : '', t('allergy'), t('diet'), t('medication'), t('accessibility'),
    first && i.minors && i.minors.authorizationRequired ? 'SIM - entregar no dia' : '', first && r.info ? (i.imageConsent ? 'Autoriza' : 'Não autoriza') : ''];
}

exports.handler = async event => {
  const action = event.path.split('/').filter(Boolean).pop();

  // Entrar e renovar a sessão: não exigem estar logado
  if (event.httpMethod === 'POST' && (action === 'login' || action === 'refresh')) {
    try {
      const b = parseBody(event);
      const r = action === 'login' ? await adminLogin(b) : await adminRefresh(b);
      return r.session ? json(200, r.session) : json(r.status, { error: r.error });
    } catch (e) {
      if (e.message === 'bad-json') return json(400, { error: 'JSON inválido.' });
      console.error('login:', e.message);
      return json(500, { error: 'Não foi possível entrar agora. Tente novamente.' });
    }
  }

  const denied = await checkAdmin(event);
  if (denied) return json(denied.status, { error: denied.error });
  try {
    // Alterar a forma de pagamento de uma inscrição (recalcula valor, taxa e parcelas)
    if (event.httpMethod === 'POST' && action === 'payment-method') {
      const b = parseBody(event);
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id))) return json(400, { error: 'ID inválido.' });
      const cur = await sb(`registrations?select=status,payment,participants&id=eq.${b.id}`);
      if (!cur.ok || !cur.data.length) return json(404, { error: 'Inscrição não encontrada.' });
      const row = cur.data[0], old = row.payment, P = loadPricing();
      if (row.status === 'cancelada') return json(409, { error: 'Esta inscrição está cancelada.' });
      if (old.paid || (old.deposits && old.deposits.length) || (old.plan && old.plan.some(x => x.paid))) return json(409, { error: 'Já existe pagamento registrado nesta inscrição. Desfaça os pagamentos antes de trocar a forma.' });
      const q = P.quote(row.participants, { method: b.method, installments: b.installments, combo: !!old.combo, leader: !!old.leader }, P.cfgFor(await getConfig(), old));
      if (q.error) return json(400, { error: q.error });
      const c = q.calc, label = p => p.method === 'pix' ? 'Pix' : p.method === 'crediario' ? `Crediário ${p.installments}x` : `Cartão ${p.installments}x`;
      const payment = { ...old, method: c.method, installments: c.installments, feePercent: c.fee, subtotal: c.subtotal, discount: c.discount, combo: c.comboOk, total: c.total, paid: false };
      delete payment.plan; delete payment.checkoutUrl;   // o link antigo vale o valor antigo
      const pl = P.plan(c, new Date().toISOString()); if (pl) payment.plan = pl;
      P.logEvent(payment, event.adminEmail, 'forma-alterada', `${label(old)} → ${label(payment)}`);
      const up = await sb(`registrations?id=eq.${b.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { payment } });
      if (!up.ok) throw new Error('db');
      return json(200, { ok: true });
    }

    // Trocar camping/dormitório de um participante
    if (event.httpMethod === 'POST' && action === 'lodging') {
      const b = parseBody(event);
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id))) return json(400, { error: 'ID inválido.' });
      const cur = await sb(`registrations?select=status,payment,participants&id=eq.${b.id}`);
      if (!cur.ok || !cur.data.length) return json(404, { error: 'Inscrição não encontrada.' });
      const reg = cur.data[0], r = loadPricing().setLodging(reg, parseInt(b.index, 10), b.lodging, await getConfig(), event.adminEmail);
      if (r.error) return json(409, { error: r.error });
      const up = await sb(`registrations?id=eq.${b.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { participants: reg.participants, payment: reg.payment } });
      if (!up.ok) throw new Error('db');
      return json(200, { ok: true, from: r.from, to: r.to });
    }

    // Desconto liderança (só no painel)
    if (event.httpMethod === 'POST' && action === 'leader') {
      const b = parseBody(event);
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id))) return json(400, { error: 'ID inválido.' });
      const cur = await sb(`registrations?select=status,payment,participants&id=eq.${b.id}`);
      if (!cur.ok || !cur.data.length) return json(404, { error: 'Inscrição não encontrada.' });
      const reg = cur.data[0], r = loadPricing().setLeader(reg, !!b.on, await getConfig(), event.adminEmail);
      if (r.error) return json(409, { error: r.error });
      const up = await sb(`registrations?id=eq.${b.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { payment: reg.payment } });
      if (!up.ok) throw new Error('db');
      return json(200, { ok: true, from: r.from, to: r.to });
    }

    // Mudar o lote de uma inscrição (1º lote = valores originais; lote atual = valores de hoje)
    if (event.httpMethod === 'POST' && action === 'lot') {
      const b = parseBody(event);
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id)) || !['first', 'current'].includes(b.lot)) return json(400, { error: 'Pedido inválido.' });
      const cur = await sb(`registrations?select=status,payment,participants&id=eq.${b.id}`);
      if (!cur.ok || !cur.data.length) return json(404, { error: 'Inscrição não encontrada.' });
      const reg = cur.data[0], r = loadPricing().relot(reg, b.lot, await getConfig(), event.adminEmail);
      if (r.error) return json(409, { error: r.error });
      const up = await sb(`registrations?id=eq.${b.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { payment: reg.payment } });
      if (!up.ok) throw new Error('db');
      return json(200, { ok: true, from: r.from, to: r.to, lot: r.lot });
    }

    // Registrar um valor pago (entrada) e desfazer um lançamento
    if (event.httpMethod === 'POST' && (action === 'payment-add' || action === 'payment-remove')) {
      const b = parseBody(event);
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id))) return json(400, { error: 'ID inválido.' });
      const cur = await sb(`registrations?select=status,payment&id=eq.${b.id}`);
      if (!cur.ok || !cur.data.length) return json(404, { error: 'Inscrição não encontrada.' });
      const reg = { status: cur.data[0].status, payment: cur.data[0].payment }, P = loadPricing();
      const r = action === 'payment-add' ? P.addDeposit(reg, b.amount, event.adminEmail, b.note) : P.removeDeposit(reg, parseInt(b.index, 10), event.adminEmail);
      if (r.error) return json(400, { error: r.error });
      const up = await sb(`registrations?id=eq.${b.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: reg.status, payment: reg.payment } });
      if (!up.ok) throw new Error('db');
      return json(200, { ok: true, status: reg.status, rest: r.rest });
    }

    // Configurações (valores do próximo turno): ficam na tabela "settings"
    if (action === 'settings') {
      const base = loadConfig();
      if (event.httpMethod === 'GET') {
        const t = await sb('settings?select=value,updated_at&key=eq.overrides');
        const eff = loadPricing().applyOverrides(base, t.ok && t.data && t.data[0] ? t.data[0].value : null);
        const raw = (t.ok && t.data && t.data[0] && t.data[0].value.lot) || base.lot || {};
        const lot = eff.lot.number !== (Number(raw.number) || 1) ? { number: eff.lot.number, date: '', prices: null } : raw;
        return json(200, { ready: t.ok, lot, leaderDiscountPercent: eff.leaderDiscountPercent ?? 20, prices: eff.prices, discountPercent: loadPricing().discountPercent(eff), defaults: { prices: base.prices, discountPercent: loadPricing().discountPercent(base) }, by: t.ok && t.data && t.data[0] ? t.data[0].value.by || null : null, updatedAt: t.ok && t.data && t.data[0] ? t.data[0].updated_at : null });
      }
      if (event.httpMethod === 'POST') {
        const v = loadPricing().sanitizeSettings(parseBody(event));
        if (v.error) return json(400, { error: v.error });
        const up = await sb('settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key: 'overrides', value: { ...v.value, by: event.adminEmail || null }, updated_at: new Date().toISOString() } });
        if (!up.ok) return json(409, { error: 'Falta criar a tabela de configurações no Supabase (rode o SQL indicado na tela).' });
        dropSettingsCache();
        return json(200, { ok: true });
      }
    }

    // Informações do site (programação, line-up, local, novidades, fotos)
    if (action === 'content') {
      if (event.httpMethod === 'GET') {
        const r = await sb('settings?select=value&key=eq.content');
        if (!r.ok) return json(409, { error: 'Falta criar a tabela de configurações no Supabase (veja a aba Valores).' });
        return json(200, { content: r.data.length ? r.data[0].value : null });
      }
      if (event.httpMethod === 'POST') {
        const b = parseBody(event, MAX_BYTES);
        if (b.reset) {
          const del = await sb('settings?key=eq.content', { method: 'DELETE', prefer: 'return=minimal' });
          return del.ok ? json(200, { ok: true }) : json(500, { error: 'Não foi possível restaurar.' });
        }
        const v = sanitizeContent(b);
        if (v.error) return json(400, { error: v.error });
        const up = await sb('settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key: 'content', value: v.value, updated_at: new Date().toISOString() } });
        return up.ok ? json(200, { ok: true }) : json(500, { error: 'Não foi possível salvar.' });
      }
    }

    // ---- Usuários do painel (só no modo e-mail + senha) ----
    if (action === 'users' || action === 'user-delete') {
      if (!authConfigured()) return json(409, { error: 'Ative o login por e-mail para gerenciar usuários.' });
      const me = event.adminEmail;
      if (event.httpMethod === 'GET' && action === 'users') {
        const r = await authAdmin('users?per_page=200');
        if (!r.ok) return json(502, { error: 'Não foi possível listar os usuários.' });
        const list = (r.data.users || []).filter(isAdminUser).map(u => ({ id: u.id, email: u.email, createdAt: u.created_at, lastSignIn: u.last_sign_in_at, fixed: pinned(u.email), me: String(u.email).toLowerCase() === me }));
        return json(200, { users: list });
      }
      if (event.httpMethod === 'POST' && action === 'users') {
        const b = parseBody(event), email = String(b.email || '').trim().toLowerCase(), password = String(b.password || '');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(400, { error: 'Informe um e-mail válido.' });
        if (password.length < 8) return json(400, { error: 'A senha precisa ter pelo menos 8 caracteres.' });
        const r = await authAdmin('users', { method: 'POST', body: { email, password, email_confirm: true, app_metadata: { role: 'admin' } } });
        if (!r.ok) {
          const msg = String((r.data && (r.data.msg || r.data.message || r.data.error_description)) || '');
          if (r.status === 422 || /already|registered|exists/i.test(msg)) return json(409, { error: 'Já existe um usuário com este e-mail.' });
          if (/password/i.test(msg)) return json(400, { error: 'Senha fraca ou inválida. Use uma senha maior e mais difícil.' });
          return json(502, { error: 'Não foi possível criar o usuário.' });
        }
        return json(200, { ok: true, email });
      }
      if (event.httpMethod === 'POST' && action === 'user-delete') {
        const id = String(parseBody(event).id || '');
        if (!/^[0-9a-f-]{36}$/i.test(id)) return json(400, { error: 'Usuário inválido.' });
        const g = await authAdmin('users/' + id);
        if (!g.ok) return json(404, { error: 'Usuário não encontrado.' });
        if (String(g.data.email).toLowerCase() === me) return json(400, { error: 'Você não pode remover o seu próprio acesso.' });
        if (pinned(g.data.email)) return json(400, { error: 'Este e-mail está fixo no Netlify (ADMIN_EMAILS) e só pode ser removido por lá.' });
        const d = await authAdmin('users/' + id, { method: 'DELETE' });
        return d.ok ? json(200, { ok: true }) : json(502, { error: 'Não foi possível remover.' });
      }
    }

    if (event.httpMethod === 'GET' && action === 'data') {
      const r = await sb('registrations?select=*&order=created_at.asc');
      if (!r.ok) throw new Error('db');
      return json(200, { registrations: r.data.map(toApi), waitlist: [], registrationOpen: loadConfig().registrationOpen, capacity: loadConfig().capacity || null, prices: (await getConfig()).prices, leaderPercent: (await getConfig()).leaderDiscountPercent ?? 20 });
    }

    if (event.httpMethod === 'POST' && action === 'status') {
      const b = parseBody(event);
      if (!['pre-cadastro', 'confirmada', 'cancelada'].includes(b.status)) return json(400, { error: 'Status inválido.' });
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id))) return json(400, { error: 'ID inválido.' });
      const cur = await sb(`registrations?select=status,payment&id=eq.${b.id}`);
      if (!cur.ok || !cur.data.length) return json(404, { error: 'Inscrição não encontrada.' });
      const reg = { status: cur.data[0].status, payment: cur.data[0].payment };
      if (reg.payment.plan) {
        if (b.status === 'confirmada') return json(400, { error: 'Este pagamento é parcelado: marque as parcelas como pagas.' });
        reg.status = b.status; loadPricing().syncPlan(reg);
      } else {
        reg.status = b.status; const P = loadPricing(), dep = (reg.payment.deposits || []).length;
        reg.payment = { ...reg.payment, paid: b.status === 'confirmada' && (!dep || P.netDue(reg.payment) - P.depositsSum(reg.payment) <= 0.001) };
      }
      loadPricing().logEvent(reg.payment, event.adminEmail, b.status);
      const up = await sb(`registrations?id=eq.${b.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: reg.status, payment: reg.payment } });
      if (!up.ok) throw new Error('db');
      return json(200, { ok: true });
    }

    // Marcar / desmarcar uma parcela do crediário
    if (event.httpMethod === 'POST' && action === 'installment') {
      const b = parseBody(event);
      if (!/^[0-9a-f-]{36}$/i.test(String(b.id))) return json(400, { error: 'ID inválido.' });
      const cur = await sb(`registrations?select=status,payment&id=eq.${b.id}`);
      if (!cur.ok || !cur.data.length) return json(404, { error: 'Inscrição não encontrada.' });
      const reg = { status: cur.data[0].status, payment: cur.data[0].payment };
      const it = reg.payment.plan && reg.payment.plan[parseInt(b.n, 10) - 1];
      if (!it) return json(404, { error: 'Parcela não encontrada.' });
      const before = reg.status;
      it.paid = !!b.paid; it.paidAt = it.paid ? new Date().toISOString() : null;
      loadPricing().syncPlan(reg);
      loadPricing().logEvent(reg.payment, event.adminEmail, it.paid ? 'parcela-paga' : 'parcela-desfeita', `Parcela ${it.n}`);
      if (reg.status !== before) loadPricing().logEvent(reg.payment, event.adminEmail, reg.status);
      const up = await sb(`registrations?id=eq.${b.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: reg.status, payment: reg.payment } });
      if (!up.ok) throw new Error('db');
      return json(200, { ok: true, status: reg.status });
    }

    if (event.httpMethod === 'GET' && action === 'export.csv') {
      const r = await sb('registrations?select=*&order=created_at.asc');
      if (!r.ok) throw new Error('db');
      const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = [['Protocolo', 'Status', 'Data', 'Nome', 'Idade', 'CPF', 'Telefone', 'Convidado por', 'Acomodação', 'Pagamento', 'Parcelas', 'Parcelas pagas', 'Total da inscrição', 'Valor líquido (organização)', 'Valor já recebido', 'Lote', 'Aprovado por', 'Aprovado em', 'Contato de emergência', 'Telefone de emergência', 'Alergia', 'Restrição alimentar', 'Medicamento controlado', 'Acessibilidade', 'Autorização de menores', 'Uso de imagem']];
      for (const x of r.data) for (const p of x.participants)
        rows.push([x.protocol, x.status, x.created_at, p.name, p.age, p.cpf, p.phone, p.district, p.lodging, x.payment.method, x.payment.installments, x.payment.plan ? x.payment.plan.filter(i => i.paid).length + '/' + x.payment.plan.length : '', x.payment.total, x.payment.method === 'cartao' ? x.payment.subtotal : x.payment.total, loadPricing().received(x), x.payment.lot || 1, ...(x.status === 'confirmada' ? (a => [a ? a.by : '', a ? a.at : ''])(loadPricing().approvedBy(x.payment)) : ['', '']), ...infoCols(x, p, p === x.participants[0])]);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="inscricoes.csv"', 'Cache-Control': 'no-store' },
        body: '﻿' + rows.map(x => x.map(q).join(';')).join('\r\n')
      };
    }
    return json(404, { error: 'Rota não encontrada.' });
  } catch (e) {
    if (e.message === 'bad-json') return json(400, { error: 'JSON inválido.' });
    console.error('admin:', e.message);
    return json(500, { error: 'Erro ao acessar o banco de dados.' });
  }
};
