// Regras de preço e pagamento (usadas pelo site e pelo servidor, para o valor ser sempre o mesmo).
//  - Pix: à vista, com 10% de desconto.
//  - Crediário: 2x ou 3x, uma parcela por mês, sem acréscimo e sem desconto (a menos do combo familiar).
//  - Cartão (maquininha): até 12x com acréscimo, só para quem foi convidado por distrito liberado (Veiga Jardim).
//  - Combo familiar (3+ participantes): 10% de desconto também no parcelado.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Pricing = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const r2 = n => Math.round(n * 100) / 100;
  // 0 a 4 anos: gratuito · 5 a 9: meia inscrição · 10 ou mais: valor integral
  const band = age => (age <= 4 ? 'gratis' : age <= 9 ? 'meia' : 'integral');
  const unit = (p, table) => {
    const b = band(p.age), base = Number(table[p.lodging]) || 0;
    return b === 'gratis' ? 0 : b === 'meia' ? r2(base / 2) : base;
  };

  // Telefone só com dígitos, sem o DDI 55 (o autopreenchimento do navegador manda +55...). Com 12 ou 13 dígitos e começando em 55, remove o 55.
  const phoneDigits = v => { let d = String(v == null ? '' : v).replace(/\D/g, ''); if (d.length >= 12 && d.startsWith('55')) d = d.slice(2); return d; };

  // Desconto (Pix à vista ou combo familiar): porcentagem sobre o valor total da inscrição.
  const discountPercent = cfg => (Number.isFinite(Number(cfg.discountPercent)) ? Number(cfg.discountPercent) : 10);

  const crediarioOpen = (cfg, now) => {
    const c = cfg.crediario || {};
    if (!c.enabled) return false;
    if (!c.until) return true;                                   // sem data limite definida
    return (now || new Date()) <= new Date(c.until + 'T23:59:59-03:00');
  };
  const cardAllowed = (participants, cfg) => {
    const d = participants[0] && participants[0].district;       // vale o "Convidado por" do responsável
    return !!d && (cfg.cardDistricts || []).includes(d);
  };
  // Parcelas liberadas no cartão: lista em cfg.cardInstallments (só as que têm taxa conhecida) ou 2..max.
  const cardOptions = cfg => {
    if (Array.isArray(cfg.cardInstallments) && cfg.cardInstallments.length) return cfg.cardInstallments.slice().sort((a, b) => a - b);
    const max = cfg.maxInstallments || 12, out = [];
    for (let i = 2; i <= max; i++) out.push(i);
    return out;
  };
  const limits = (method, cfg) => method === 'crediario'
    ? { min: 2, max: (cfg.crediario && cfg.crediario.maxInstallments) || 3 }
    : method === 'cartao' ? { min: 2, max: cfg.maxInstallments || 12 } : { min: 1, max: 1 };

  // participants: [{ age, lodging, district }]; payment: { method: 'pix'|'crediario'|'cartao', installments, combo }
  function compute(participants, payment, cfg) {
    const method = ['pix', 'crediario', 'cartao'].includes(payment.method) ? payment.method : 'pix';
    const lim = limits(method, cfg);
    let n = method === 'pix' ? 1 : Math.min(Math.max(parseInt(payment.installments, 10) || lim.min, lim.min), lim.max);
    if (method === 'cartao') { const o = cardOptions(cfg); if (!o.includes(n)) n = o.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), o[0]); }
    const payers = participants.filter(p => p.age >= 5).length;            // quem paga (inclui meia)
    const minPeople = (cfg.combo && cfg.combo.minParticipants) || 3;
    const comboOk = !!payment.combo && participants.length >= minPeople;     // combo familiar
    const avista = method === 'pix';
    const leader = !!payment.leader;                                        // desconto liderança: só o painel define
    const discounted = avista || comboOk || leader;                         // o desconto não acumula
    const pct = leader ? (Number.isFinite(Number(cfg.leaderDiscountPercent)) ? Number(cfg.leaderDiscountPercent) : 20) : discountPercent(cfg);
    const lines = participants.map(p => { const full = unit(p, cfg.prices); return { band: band(p.age), lodging: p.lodging, full, price: discounted ? r2(full * (1 - pct / 100)) : full }; });
    const listTotal = r2(lines.reduce((s, l) => s + l.full, 0));
    const subtotal = discounted ? r2(listTotal * (1 - pct / 100)) : listTotal;   // o desconto é de pct% sobre o valor total
    const fee = method === 'cartao' ? Number(cfg.installmentFees && cfg.installmentFees[String(n)]) || 0 : 0;
    const total = r2(fee > 0 ? subtotal / (1 - fee / 100) : subtotal);   // por dentro: a taxa da maquininha sai do total e a organização fica com o subtotal
    return { method, installments: n, leader, leaderPct: leader ? pct : 0, payers, comboOk, minPeople, avista, discounted, lines, listTotal, subtotal, discount: r2(listTotal - subtotal), fee, total, min: lim.min, max: lim.max };
  }

  // Valida a forma de pagamento e calcula o valor. Usado pelo servidor.
  function quote(participants, payment, cfg, now) {
    payment = payment || {};
    if (!['pix', 'crediario', 'cartao'].includes(payment.method)) return { error: 'Escolha a forma de pagamento.' };
    if (payment.method === 'crediario' && !crediarioOpen(cfg, now)) return { error: 'O pagamento parcelado pelo crediário não está mais disponível.' };
    if (payment.method === 'cartao' && !cardAllowed(participants, cfg))
      return { error: 'O parcelamento no cartão está disponível apenas para inscrições convidadas por: ' + (cfg.cardDistricts || []).join(', ') + '.' };
    if (payment.method !== 'pix') {
      const lim = limits(payment.method, cfg), n = parseInt(payment.installments, 10);
      if (payment.method === 'cartao') {
        if (!cardOptions(cfg).includes(n)) return { error: 'Parcelas disponíveis no cartão: ' + cardOptions(cfg).map(x => x + 'x').join(', ') + '.' };
      } else if (!(n >= lim.min && n <= lim.max)) return { error: 'Número de parcelas inválido (de ' + lim.min + ' a ' + lim.max + ').' };
    }
    const calc = compute(participants, payment, cfg);
    if (calc.payers < 1) return { error: 'É preciso ao menos um participante com 5 anos ou mais (crianças de 0 a 4 anos são gratuitas).' };
    if (payment.combo && !calc.comboOk) return { error: 'O combo familiar vale para inscrições com ' + calc.minPeople + ' ou mais participantes.' };
    return { calc };
  }

  // Parcelas do crediário: uma por mês, a partir da data do cadastro.
  function addMonths(iso, i) {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    const last = new Date(Date.UTC(y, m - 1 + i + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + i, Math.min(d, last))).toISOString().slice(0, 10);
  }
  function plan(calc, startIso) {
    if (calc.method !== 'crediario') return null;
    const n = calc.installments, base = Math.floor((calc.total / n) * 100) / 100;
    return Array.from({ length: n }, (_, i) => ({
      n: i + 1, amount: i === n - 1 ? r2(calc.total - base * (n - 1)) : base,
      due: addMonths(startIso, i), paid: false, paidAt: null
    }));
  }

  // Mantém status e "pago" coerentes com as parcelas do crediário:
  // 1ª parcela paga => inscrição confirmada; todas pagas => quitado.
  function syncPlan(reg) {
    const pl = reg.payment && reg.payment.plan;
    if (!pl) return reg;
    const paid = pl.filter(x => x.paid).length;
    if (reg.status !== 'cancelada') reg.status = paid > 0 ? 'confirmada' : 'pre-cadastro';
    reg.payment.paid = paid === pl.length;
    return reg;
  }
  // Auditoria: quem confirmou, cancelou ou marcou parcela (últimos 40 eventos em payment.log).
  function logEvent(payment, by, action, detail) {
    const log = Array.isArray(payment.log) ? payment.log : [];
    log.push({ at: new Date().toISOString(), by: String(by || 'não identificado').slice(0, 120), action, ...(detail ? { detail: String(detail).slice(0, 120) } : {}) });
    payment.log = log.slice(-40);
    return payment;
  }
  // Último evento de confirmação (quem aprovou a inscrição).
  const approvedBy = payment => { const l = (payment && payment.log) || []; for (let i = l.length - 1; i >= 0; i--) if (l[i].action === 'confirmada') return l[i]; return null; };
  const planInfo = payment => {
    const pl = payment && payment.plan; if (!pl) return null;
    const next = pl.find(x => !x.paid);
    return { paid: pl.filter(x => x.paid).length, total: pl.length, next: next ? next.due : null, amount: next ? next.amount : null };
  };

  // Informações só do responsável (1º participante): contato de emergência, saúde e menores de idade.
  const cl = (s, n) => String(s == null ? '' : s).replace(/[<>]/g, '').trim().slice(0, n || 200);
  const HEALTH = { allergy: 'alergia', diet: 'restrição alimentar', medication: 'medicamento controlado', accessibility: 'acessibilidade ou atenção especial' };
  // Saúde e acessibilidade: uma resposta por participante.
  function checkHealth(raw, participants) {
    const out = [];
    for (let i = 0; i < participants.length; i++) {
      const h = (raw && raw[i] && raw[i].health) || {}, res = {};
      for (const k of Object.keys(HEALTH)) {
        const x = h[k] || {}, has = x.has === true, text = cl(x.text, 200);
        if (has && !text) return { error: 'Descreva (' + HEALTH[k] + ') para ' + participants[i].name + '.' };
        res[k] = { has, text: has ? text : '' };
      }
      out.push(res);
    }
    return { value: out };
  }

  function checkInfo(info, participants) {
    info = info || {};
    const em = info.emergency || {}, name = cl(em.name, 80), phone = phoneDigits(em.phone), relation = cl(em.relation, 40);
    if (name.length < 3) return { error: 'Informe o nome do contato de emergência.' };
    if (phone.length < 10 || phone.length > 11) return { error: 'Informe um telefone válido para o contato de emergência.' };
    if (info.imageConsent !== true) return { error: 'A autorização de uso de imagem é necessária para concluir a inscrição.' };
    const anyMinor = participants.some(x => x.age < 18), respMinor = participants[0].age < 18, m = info.minors || {};
    let accompanied = null, required = false, ack = false;
    if (anyMinor) {
      if (respMinor) accompanied = false;                // responsável menor de idade: precisa de autorização
      else {
        if (typeof m.accompanied !== 'boolean') return { error: 'Informe se os menores de idade estarão acompanhados de pai, mãe ou responsável legal.' };
        accompanied = m.accompanied;
      }
      required = !accompanied; ack = m.authorizationAck === true;
      if (required && !ack) return { error: 'Confirme que a autorização assinada dos responsáveis será entregue no dia do retiro.' };
    }
    return { value: { emergency: { name, phone, relation }, imageConsent: info.imageConsent === true, minors: { any: anyMinor, accompanied, authorizationRequired: required, authorizationAck: ack } } };
  }

  // ---- Valor pago em parcelas livres (entrada + restante depois), só para Pix/cartão (o crediário tem as suas parcelas) ----
  const netDue = payment => (payment.method === 'cartao' ? payment.subtotal : payment.total) || 0;   // o que a organização recebe
  const depositsSum = payment => r2((payment.deposits || []).reduce((s, d) => s + (Number(d.amount) || 0), 0));
  // Quanto da inscrição já foi recebido (líquido da organização)
  const received = reg => {
    const pay = reg.payment;
    if (pay.plan) return r2(pay.plan.filter(i => i.paid).reduce((a, i) => a + i.amount, 0));
    if ((pay.deposits || []).length) return Math.min(depositsSum(pay), r2(netDue(pay)));
    return reg.status === 'confirmada' ? r2(netDue(pay)) : 0;
  };
  const fmtBrl = n => 'R$ ' + Number(n).toFixed(2).replace('.', ',');
  function addDeposit(reg, amount, by, note) {
    const pay = reg.payment;
    if (reg.status === 'cancelada') return { error: 'Esta inscrição está cancelada.' };
    if (pay.plan) return { error: 'Esta inscrição é parcelada (crediário): marque as parcelas como pagas.' };
    const a = r2(Number(String(amount).replace(',', '.')));
    if (!(a > 0)) return { error: 'Informe um valor maior que zero.' };
    const left = r2(netDue(pay) - depositsSum(pay));
    if (a > left + 0.001) return { error: 'O valor é maior que o restante (' + fmtBrl(left) + ').' };
    const before = reg.status;
    pay.deposits = [...(pay.deposits || []), { amount: a, at: new Date().toISOString(), by: String(by || 'não identificado').slice(0, 120), ...(note ? { note: String(note).slice(0, 80) } : {}) }];
    const rest = r2(netDue(pay) - depositsSum(pay));
    pay.paid = rest <= 0.001;
    logEvent(pay, by, 'pagamento-parcial', fmtBrl(a) + (rest > 0.001 ? ' · falta ' + fmtBrl(rest) : ' · quitado'));
    // Só confirma quando quitar; com entrada, continua pré-cadastro (pagamento parcial)
    if (pay.paid && reg.status === 'pre-cadastro') { reg.status = 'confirmada'; logEvent(pay, by, 'confirmada', 'Pagamento quitado'); }
    return { ok: true, rest, status: reg.status };
  }
  function removeDeposit(reg, index, by) {
    const pay = reg.payment, d = (pay.deposits || [])[index];
    if (!d) return { error: 'Pagamento não encontrado.' };
    const was = pay.paid;
    pay.deposits = pay.deposits.filter((_, i) => i !== index);
    if (!pay.deposits.length) delete pay.deposits;
    pay.paid = r2(netDue(pay) - depositsSum(pay)) <= 0.001 && (pay.deposits || []).length > 0;
    logEvent(pay, by, 'pagamento-desfeito', fmtBrl(d.amount));
    if (was && !pay.paid && reg.status === 'confirmada') { reg.status = 'pre-cadastro'; logEvent(pay, by, 'pre-cadastro', 'Pagamento deixou de estar quitado'); }
    return { ok: true };
  }

  // ---- Configurações editáveis no painel (valores do próximo turno) ----
  const money = v => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? r2(n) : NaN; };
  function sanitizeSettings(b) {
    b = b || {};
    const camping = money(b.prices && b.prices.camping), dormitorio = money(b.prices && b.prices.dormitorio), disc = money(b.discountPercent);
    if (!(camping > 0 && camping <= 5000) || !(dormitorio > 0 && dormitorio <= 5000)) return { error: 'Informe valores válidos para camping e dormitório (entre R$ 1 e R$ 5.000).' };
    if (!(disc >= 0 && disc <= 50)) return { error: 'O desconto deve ficar entre 0% e 50%.' };
    const l = b.lot || {}, number = l.number == null || l.number === '' ? 1 : Number(l.number), date = String(l.date || '');
    if (!(Number.isInteger(number) && number >= 1 && number <= 20)) return { error: 'O número do lote deve ser de 1 a 20.' };
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Data de virada inválida.' };
    const blank = v => v == null || String(v).trim() === '';
    let next = null;
    if (!blank(l.prices && l.prices.camping) || !blank(l.prices && l.prices.dormitorio)) {
      next = { camping: money(l.prices.camping), dormitorio: money(l.prices.dormitorio) };
      if (!(next.camping > 0 && next.camping <= 5000) || !(next.dormitorio > 0 && next.dormitorio <= 5000)) return { error: 'No próximo lote, preencha os dois valores (camping e dormitório) ou deixe os dois vazios.' };
      if (!date) return { error: 'Para trocar os valores automaticamente, informe a data da virada.' };
    }
    const lead = b.leaderDiscountPercent == null || b.leaderDiscountPercent === '' ? 20 : money(b.leaderDiscountPercent);
    if (!(lead >= 0 && lead <= 100)) return { error: 'O desconto liderança deve ficar entre 0% e 100%.' };
    return { value: { prices: { camping, dormitorio }, discountPercent: disc, leaderDiscountPercent: lead, lot: { number, date, prices: next } } };
  }
  function applyOverrides(cfg, ov, now) {
    ov = ov && typeof ov === 'object' ? ov : {};
    // basePrices = valores do 1º lote (config.json), usados nas inscrições antigas que não guardaram o valor
    const out = { ...cfg, prices: { ...cfg.prices }, basePrices: cfg.prices, baseDiscountPercent: discountPercent(cfg) };
    if (ov.prices) for (const k of ['camping', 'dormitorio']) if (Number(ov.prices[k]) > 0) out.prices[k] = Number(ov.prices[k]);
    if (ov.discountPercent != null && Number.isFinite(Number(ov.discountPercent))) out.discountPercent = Number(ov.discountPercent);
    if (ov.leaderDiscountPercent != null && Number.isFinite(Number(ov.leaderDiscountPercent))) out.leaderDiscountPercent = Number(ov.leaderDiscountPercent);
    // Lotes: na data da virada (00h de Brasília) passam a valer os valores do próximo lote, se informados
    const lot = ov.lot || cfg.lot || {};
    let number = Number(lot.number) || 1, next = null;
    if (lot.date) {
      if ((now || new Date()) >= new Date(lot.date + 'T00:00:00-03:00')) { if (lot.prices) { out.prices = { ...out.prices, ...lot.prices }; number += 1; } }
      else next = { date: lot.date, number: number + 1 };
    }
    out.lot = { number, next };
    return out;
  }
  // Muda uma inscrição de lote: recalcula com os valores do lote escolhido (só sem pagamento registrado)
  function relot(reg, which, cfg, by) {
    const old = reg.payment;
    if (reg.status === 'cancelada') return { error: 'Esta inscrição está cancelada.' };
    if (old.paid || (old.deposits && old.deposits.length) || (old.plan && old.plan.some(x => x.paid))) return { error: 'Já existe pagamento registrado nesta inscrição. Desfaça os pagamentos antes de trocar o lote.' };
    const first = which === 'first', number = first ? 1 : (cfg.lot && cfg.lot.number) || 1;
    const prices = first ? cfg.basePrices || cfg.prices : cfg.prices, disc = first ? (cfg.baseDiscountPercent != null ? cfg.baseDiscountPercent : discountPercent(cfg)) : discountPercent(cfg);
    const q = quote(reg.participants, { method: old.method, installments: old.installments, combo: !!old.combo, leader: !!old.leader }, { ...cfgFor(cfg, old), prices, discountPercent: disc });
    if (q.error) return { error: q.error };
    const c = q.calc, payment = { ...old, installments: c.installments, feePercent: c.fee, subtotal: c.subtotal, discount: c.discount, combo: c.comboOk, total: c.total, paid: false, lot: number, prices: { ...prices }, discountPercent: disc };
    delete payment.plan; delete payment.checkoutUrl;   // o link antigo vale o valor antigo
    const pl = plan(c, new Date().toISOString()); if (pl) payment.plan = pl;
    logEvent(payment, by, 'lote-alterado', (old.lot || 1) + 'º lote → ' + number + 'º lote · ' + fmtBrl(old.total) + ' → ' + fmtBrl(payment.total));
    reg.payment = payment;
    return { ok: true, from: old.total, to: payment.total, lot: number };
  }
  // Desconto liderança (definido só no painel): liga/desliga e recalcula o valor (só sem pagamento registrado)
  function setLeader(reg, on, cfg, by) {
    const old = reg.payment;
    if (reg.status === 'cancelada') return { error: 'Esta inscrição está cancelada.' };
    if (old.paid || (old.deposits && old.deposits.length) || (old.plan && old.plan.some(x => x.paid))) return { error: 'Já existe pagamento registrado nesta inscrição. Desfaça os pagamentos antes de mudar o desconto.' };
    const pct = Number.isFinite(Number(cfg.leaderDiscountPercent)) ? Number(cfg.leaderDiscountPercent) : 20;
    const q = quote(reg.participants, { method: old.method, installments: old.installments, combo: !!old.combo, leader: !!on }, { ...cfgFor(cfg, old), leaderDiscountPercent: on ? pct : old.leaderPercent });
    if (q.error) return { error: q.error };
    const c = q.calc, payment = { ...old, installments: c.installments, feePercent: c.fee, subtotal: c.subtotal, discount: c.discount, combo: c.comboOk, total: c.total, paid: false };
    if (on) { payment.leader = true; payment.leaderPercent = pct; } else { delete payment.leader; delete payment.leaderPercent; }
    delete payment.plan; delete payment.checkoutUrl;   // o link antigo vale o valor antigo
    const pl = plan(c, new Date().toISOString()); if (pl) payment.plan = pl;
    logEvent(payment, by, on ? 'lideranca-ligada' : 'lideranca-desligada', fmtBrl(old.total) + ' → ' + fmtBrl(payment.total) + (on ? ' (' + pct + '%)' : ''));
    reg.payment = payment;
    return { ok: true, from: old.total, to: payment.total };
  }
  // Troca camping/dormitório de um participante e recalcula (só sem pagamento registrado)
  function setLodging(reg, index, lodging, cfg, by) {
    const old = reg.payment, p = reg.participants[index];
    if (!p || !['camping', 'dormitorio'].includes(lodging)) return { error: 'Pedido inválido.' };
    if (p.lodging === lodging) return { error: 'Já está nesta acomodação.' };
    if (reg.status === 'cancelada') return { error: 'Esta inscrição está cancelada.' };
    if (old.paid || (old.deposits && old.deposits.length) || (old.plan && old.plan.some(x => x.paid))) return { error: 'Já existe pagamento registrado nesta inscrição. Desfaça os pagamentos antes de trocar a acomodação.' };
    const parts = reg.participants.map((x, i) => (i === index ? { ...x, lodging } : x));
    const q = quote(parts, { method: old.method, installments: old.installments, combo: !!old.combo, leader: !!old.leader }, cfgFor(cfg, old));
    if (q.error) return { error: q.error };
    const c = q.calc, payment = { ...old, installments: c.installments, feePercent: c.fee, subtotal: c.subtotal, discount: c.discount, combo: c.comboOk, total: c.total, paid: false };
    delete payment.plan; delete payment.checkoutUrl;   // o link antigo vale o valor antigo
    const pl = plan(c, new Date().toISOString()); if (pl) payment.plan = pl;
    const L = { camping: 'Camping', dormitorio: 'Dormitório' };
    logEvent(payment, by, 'acomodacao-alterada', p.name.split(' ')[0] + ': ' + L[p.lodging] + ' → ' + L[lodging] + ' · ' + fmtBrl(old.total) + ' → ' + fmtBrl(payment.total));
    reg.participants = parts; reg.payment = payment;
    return { ok: true, from: old.total, to: payment.total };
  }
  // Regras com que uma inscrição foi feita: o valor dela não muda quando vira o lote
  const cfgFor = (cfg, payment) => ({ ...cfg, leaderDiscountPercent: payment.leaderPercent != null ? payment.leaderPercent : cfg.leaderDiscountPercent, prices: payment.prices || cfg.basePrices || cfg.prices, discountPercent: payment.discountPercent != null ? payment.discountPercent : (cfg.baseDiscountPercent != null ? cfg.baseDiscountPercent : cfg.discountPercent) });

  return { compute, quote, plan, syncPlan, planInfo, checkInfo, checkHealth, cardOptions, band, crediarioOpen, cardAllowed, discountPercent, logEvent, approvedBy, phoneDigits, netDue, depositsSum, received, addDeposit, removeDeposit, sanitizeSettings, applyOverrides, cfgFor, relot, setLeader, setLodging };
});
