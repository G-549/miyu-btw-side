// btw-side 的网页部分：右侧边栏的「旁问 /btw」卡片（照「文件修改」那张：行 + 折行 + 放大看 + 上下切换）。
// 每个会话只看自己的旁问；卡片上只留最近一条，其余折进「其余 N 条」，放大页里能搜、能上下切、能复制。

const SVG_NS = 'http://www.w3.org/2000/svg';
const PATH = {
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  down: 'm6 9 6 6 6-6',
  up: 'm18 15-6-6-6 6',
  check: 'M20 6 9 17l-5-5',
  x: 'M18 6 6 18M6 6l12 12',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
};

function svg(d, cls) {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', cls || 'icon');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function oneLine(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

function blobOf(it) {
  return [it.q, it.a, it.ctx, it.at, it.state].map((x) => String(x ?? '')).join('\n').toLowerCase();
}

export function apply(ctx) {
  const t = (k, f) => ctx.text(k, f);
  const core = ctx.core;
  const side = ctx.side || null;
  const work = side?.work || null;
  const STATE = `${ctx.id}.expanded`;

  let session = null;
  let items = [];
  let cardRef = null;
  let countNode = null;
  let bodyNode = null;
  let big = null;
  let bigNodes = { list: null, pane: null, count: null, query: null, prev: null, next: null };
  let query = '';
  let pick = null;
  let expanded = '';   // 卡片里就地展开的那一条（fork）；'' 表示自动展开最新一条，'-' 表示全收起
  const stepOpen = new Set();   // 展开了的步骤 id（听思考全文/工具参数和结果）

  const opened = () => {
    const g = ctx.storage.get(STATE, {});
    return g && typeof g === 'object' && !Array.isArray(g) ? { ...g } : {};
  };
  const isOpen = (sid) => opened()[sid] === true;
  const setOpen = (sid, on) => {
    const m = opened();
    if (on) m[sid] = true;
    else delete m[sid];
    ctx.storage.set(STATE, m);
  };

  const stateOf = (it) => it.state || (it.a ? 'done' : 'doing');

  function answerText(it) {
    const a = String(it.a || '').trim();
    if (a) return a;
    if (stateOf(it) === 'doing') return t('now');
    return t('failed');
  }

  // 一行问题：折叠的、展开的头行都用这同一个，样式和排列完全一致（图标、问题、时间、状态）
  function headButton(it, opts = {}) {
    const state = stateOf(it);
    const btn = el('button', 'btw-row');
    btn.type = 'button';
    btn.title = `${it.q || ''}\n${answerText(it)}`;
    if (opts.expanded) btn.setAttribute('aria-expanded', 'true');
    const kind = el('span', 'btw-kind');
    kind.append(svg(PATH.message));
    const name = el('span', 'btw-name', oneLine(it.q, 120));
    const at = el('span', 'btw-at', it.at ? String(it.at).split(' ').pop() : '');
    const st = el('span', `btw-state is-${state}`);
    if (state === 'done') st.append(svg(PATH.check));
    else if (state === 'failed') st.append(svg(PATH.x));
    else {
      // 正在答：唯一的一处——一个圈加一句字
      at.className = 'btw-at is-working';
      at.replaceChildren(el('i', 'btw-spin'), el('span', '', t('now')));
    }
    btn.append(kind, name, at, st);
    if (opts.picked) btn.classList.add('is-picked');
    btn.onclick = () => {
      if (opts.onPick) opts.onPick(it);
      else toggleExpanded(it.fork);
    };
    return btn;
  }

  function rowNode(it, opts = {}) {
    return headButton(it, opts);
  }

  function currentExpanded() {
    if (expanded === '-') return null;
    if (expanded && items.some((x) => x.fork === expanded)) return expanded;
    return items[0]?.fork ?? null;
  }

  function toggleExpanded(fork) {
    const cur = currentExpanded();
    if (cur === fork) expanded = '-';
    else expanded = fork;
    renderCard();
  }

  // 卡片里就地展开的一条：上面是问题行（和折起来时一模一样），下面向下延展答案、当时、复制
  // 分叉的步骤链：正在答时能看到它做了哪几步（工具 + 参数摘要 + 状态），答完留着
  // 一步只能展开看全文：点一下展开/收起，展开了把思考全文、参数、结果露出来
  function stepDetailText(st) {
    const parts = [];
    if (st.text) parts.push(st.text.trim());
    if (st.args) parts.push(st.args);
    if (st.result) parts.push(st.result);
    if (!parts.length && st.detail) parts.push(st.detail);
    return parts.join('\n\n');
  }

  function stepNode(st, openSet) {
    const stState = st.state || 'done';
    const more = stepDetailText(st);
    const wrap = el('div', 'btw-step-wrap');
    const row = el('button', 'btw-step is-' + stState + (more ? ' is-foldable' : ''));
    row.type = 'button';
    if (more) {
      const isOpen = openSet.has(st.id);
      row.setAttribute('aria-expanded', String(isOpen));
      row.onclick = () => {
        if (openSet.has(st.id)) openSet.delete(st.id);
        else openSet.add(st.id);
        drawAll();
      };
    }
    const mark = el('span', 'btw-step-mark');
    if (stState === 'running') mark.append(el('i', 'btw-spin'));
    else if (stState === 'error') mark.append(svg(PATH.x));
    else mark.append(svg(PATH.check));
    row.append(mark, el('span', 'btw-step-tool', st.tool || 'tool'));
    if (more) {
      row.append(el('span', 'btw-step-detail', oneLine(st.detail || st.text || st.args || st.result || '', 70)));
      const dur = typeof st.dur_ms === 'number' && st.dur_ms >= 0
        ? (st.dur_ms >= 1000 ? `${(st.dur_ms / 1000).toFixed(1)}s` : `${st.dur_ms}ms`) : '';
      if (dur) row.append(el('span', 'btw-step-dur', dur));
      const chev = el('span', 'btw-step-chev');
      chev.append(svg(openSet.has(st.id) ? PATH.up : PATH.down));
      row.append(chev);
      wrap.append(row);
      if (openSet.has(st.id)) {
        const pre = el('div', 'btw-step-full', more.length > 6000 ? more.slice(0, 6000) + '\n…' : more);
        wrap.append(pre);
      }
    } else {
      wrap.append(row);
    }
    return wrap;
  }

  function stepsNode(it) {
    const steps = Array.isArray(it.steps) ? it.steps : [];
    if (!steps.length) return null;
    const box = el('div', 'btw-steps');
    box.append(el('div', 'btw-steps-head', t('steps', { n: steps.length })));
    for (const st of steps) box.append(stepNode(st, stepOpen));
    return box;
  }

  function expandedItem(it) {
    const box = el('div', 'btw-item is-open');
    const state = stateOf(it);
    const head = headButton(it, { expanded: true });
    const body = el('div', 'btw-item-body');
    const chain = stepsNode(it);
    if (it.a) body.append(el('div', 'btw-item-a is-done', answerText(it)));
    if (chain) body.append(chain);
    const meta = [];
    if (it.at) meta.push(`${t('at')} ${it.at}`);
    if (it.ctx) meta.push(`${t('when')}：${oneLine(it.ctx, 60)}`);
    if (meta.length) body.append(el('div', 'btw-item-meta', meta.join(' · ')));
    if (it.a) {
      const cp = el('button', 'btw-copy');
      cp.type = 'button';
      cp.append(svg(PATH.copy), el('span', '', t('copy')));
      cp.onclick = async () => {
        try {
          await ctx.host?.clipboard?.write?.(it.a);
          ctx.composer?.say?.(t('copied'), true);
        } catch (err) {
          ctx.composer?.say?.(String(err?.message ?? err));
        }
      };
      body.append(cp);
    }
    box.append(head, body);
    return box;
  }

  function drawAll() {
    renderCard();
    if (big) drawBig();
  }

  function itemNode(it) {
    return it.fork === currentExpanded() ? expandedItem(it) : rowNode(it);
  }

  function foldNode(open, rest) {
    const b = el('button', 'btw-fold-row');
    b.type = 'button';
    b.setAttribute('aria-expanded', String(open));
    const ic = el('span', 'btw-fold-icon');
    ic.append(svg(open ? PATH.up : PATH.down));
    b.append(ic, el('span', 'btw-fold-count', open ? t('collapse') : t('rest', { n: rest })));
    b.onclick = () => {
      setOpen(session, !open);
      // 收起来时回到只展开最新一条
      if (open) expanded = '';
      renderCard();
    };
    return b;
  }

  // ── 侧栏卡片：只留最近一条；其余折进「其余 N 条」 ──

  function renderCard() {
    if (!cardRef) return;
    const card = cardRef;
    const open = isOpen(session);
    const out = [];
    const shown = open ? items : items.slice(0, 1);
    for (const it of shown) out.push(itemNode(it));
    const rest = items.length - shown.length;
    if (rest > 0) out.push(foldNode(false, rest));
    else if (open && items.length > 1) out.push(foldNode(true, 0));
    if (countNode) countNode.textContent = items.length ? t('count', { n: items.length }) : '';
    if (bodyNode) {
      bodyNode.replaceChildren(...out);
      // 按实际像素报行数（30px 一行）：就地展开的答案有多高就留多高；条目多时封顶，卡里自己滚
      const px = bodyNode.scrollHeight || 0;
      const rows = px > 0 ? Math.ceil(px / 30) : shown.length;
      card.size(Math.max(1, Math.min(rows, 7)));
    }
    card.show(items.length > 0);
    card.fold();
  }

  // ── 放大看 ──

  function visible() {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => blobOf(it).includes(q));
  }

  function paneNode(it) {
    const state = stateOf(it);
    const box = el('div', 'btw-pane-body');
    const head = el('div', 'btw-pane-head');
    head.append(el('div', 'btw-pane-q', it.q || ''));
    const meta = el('div', 'btw-pane-meta');
    if (it.at) meta.append(el('span', '', `${t('at')} ${it.at}`));
    if (it.seq) meta.append(el('span', '', `${t('pos')} ${it.seq}`));
    head.append(meta);
    if (it.ctx) head.append(el('div', 'btw-pane-ctx', `${t('when')}：${it.ctx}`));
    const chain = stepsNode(it);
    const ans = it.a ? el('div', 'btw-pane-a is-done', answerText(it))
      : (state !== 'doing' ? el('div', 'btw-pane-a is-failed', answerText(it)) : null);
    const acts = el('div', 'btw-pane-acts');
    if (it.a) {
      const cp = el('button', 'btw-copy');
      cp.type = 'button';
      cp.append(svg(PATH.copy));
      cp.append(el('span', '', t('copy')));
      cp.onclick = async () => {
        try {
          await ctx.host?.clipboard?.write?.(it.a);
          ctx.composer?.say?.(t('copied'), true);
        } catch (err) {
          ctx.composer?.say?.(String(err?.message ?? err));
        }
      };
      acts.append(cp);
    }
    box.append(head, ...(ans ? [ans] : []), ...(chain ? [chain] : []), acts);
    return box;
  }

  function step(by) {
    const list = visible();
    if (!list.length) return;
    const at = list.findIndex((x) => x.fork === pick);
    const to = list[at + by];
    if (to) pick = to.fork;
    drawBig();
  }

  function drawBig() {
    if (!big) return;
    const list = visible();
    const picked = list.find((x) => x.fork === pick) ?? list[0];
    pick = picked ? picked.fork : null;
    const nodes = list.map((it) => rowNode(it, { picked: it.fork === pick, onPick: (x) => { pick = x.fork; drawBig(); } }));
    if (!nodes.length) nodes.push(el('p', 'btw-none', query.trim() ? t('no_match') : t('empty')));
    bigNodes.list.replaceChildren(...nodes);
    bigNodes.list.querySelector?.('.is-picked')?.scrollIntoView?.({ block: 'nearest' });
    if (picked) bigNodes.pane.replaceChildren(paneNode(picked));
    else bigNodes.pane.replaceChildren(el('p', 'btw-none', query.trim() ? t('no_match') : t('empty')));
    bigNodes.count.textContent = query.trim() ? `${list.length}/${items.length}` : (items.length ? t('count', { n: items.length }) : '');
    const at = list.findIndex((x) => x.fork === pick);
    if (bigNodes.prev) bigNodes.prev.disabled = at <= 0;
    if (bigNodes.next) bigNodes.next.disabled = at < 0 || at >= list.length - 1;
  }

  function toolBtn(d, label, onclick) {
    const b = el('button', 'icon-button artifact-action btw-nav');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.append(svg(d));
    b.onclick = onclick;
    return b;
  }

  function openBig(fork) {
    if (!work?.present) return;
    if (!big) {
      const wrap = el('div', 'btw-big');
      const sideCol = el('div', 'btw-big-side');
      const search = el('input', 'btw-search');
      search.type = 'search';
      search.placeholder = t('search');
      search.setAttribute('aria-label', t('search'));
      search.value = query;
      search.oninput = () => { query = search.value; drawBig(); };
      const list = el('div', 'btw-big-list');
      const searchWrap = el('div', 'btw-search-wrap');
      searchWrap.append(svg(PATH.search, 'icon btw-search-ic'), search);
      sideCol.append(searchWrap, list);
      const pane = el('div', 'btw-big-pane');
      wrap.append(sideCol, pane);
      const title = el('strong', 'btw-big-title', t('title'));
      const count = el('span', 'btw-count');
      const prev = toolBtn(PATH.up, t('prev'), () => step(-1));
      const next = toolBtn(PATH.down, t('next'), () => step(1));
      big = { title };
      bigNodes = { list, pane, count, query: search, prev, next };
      work.present({
        lead: [title, count],
        actions: [prev, next],
        body: wrap,
        leave: () => {
          big = null;
          bigNodes = { list: null, pane: null, count: null, query: null, prev: null, next: null };
          query = '';
          if (!work.state?.().presenting) reopenSide();
        },
      });
    }
    if (fork) pick = fork;
    drawBig();
  }

  function reopenSide() {
    if (!side?.open) return;
    if (side.mode?.()) return;
    side.open(side.fits?.() ? 'narrow' : 'overlay');
  }

  function closeBig() {
    try {
      work?.unpresent?.();
      work?.close?.();
    } catch { /* ignore */ }
    reopenSide();
  }

  // ── 数据 ──

  async function refresh() {
    const sid = session;
    if (!sid) {
      items = [];
      renderCard();
      if (big) drawBig();
      return;
    }
    try {
      const got = await core.request('package.call', { package: ctx.id, method: 'list', params: { session: sid } });
      if (sid !== session) return;
      const prevTop = items[0]?.fork ?? null;
      items = Array.isArray(got?.items) ? got.items : [];
      if ((items[0]?.fork ?? null) !== prevTop) expanded = '';   // 来了新的一条：自动展开它
    } catch {
      items = [];
    }
    renderCard();
    if (big) drawBig();
  }

  const onPush = (method, params) => {
    if (method === 'package.event' && params?.package === ctx.id && params?.event === 'changed') {
      const sid = params?.data?.session;
      if (!sid || sid === session) refresh();
    } else if (method === 'resync' && params?.stream === 'package') {
      core.request('subscribe', { stream: 'package', package: ctx.id }).catch(() => {});
      refresh();
    }
  };
  core.onPush(onPush);
  ctx.effect(() => () => {
    core.pushes?.delete?.(onPush);
    core.request('unsubscribe', { stream: 'package', package: ctx.id }).catch(() => {});
  });
  core.request('subscribe', { stream: 'package', package: ctx.id }).catch(() => {});

  // 每个会话只看自己的：不用 topOf，子代理/分叉会话各归各的
  const onSession = (next) => {
    next = next ?? null;
    if (next === session) return;
    session = next;
    pick = null;
    query = '';
    expanded = '';
    if (big) closeBig();
    refresh();
  };
  ctx.on('view.changed', (v) => onSession(v?.session ?? null));
  ctx.on('session.opened', (id) => onSession(id ?? null));
  session = ctx.chat?.current?.() ?? null;

  ctx.slots.mount('side.cards', {
    id: `${ctx.id}/btw`,
    order: 95,
    name: t('title'),
    icon: 'messages-square',
    keep: 3,
    shrink: 4,
    render(card) {
      card.icon('messages-square');
      card.title(t('title'));
      countNode = el('span', 'btw-count');
      card.head(countNode);
      card.link(() => openBig());
      bodyNode = el('div', 'btw-card-body');
      card.body(bodyNode);
      card.show(false);
      card.fold();
      cardRef = card;
      renderCard();
      refresh();
      return () => {
        cardRef = null;
        countNode = null;
        bodyNode = null;
        if (big) closeBig();
      };
    },
  });
}
