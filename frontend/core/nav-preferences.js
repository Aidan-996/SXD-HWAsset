'use strict';
/* 侧栏显示偏好只控制布局，原有权限过滤仍由 applyRoleUI 负责。 */
const navPreferences = (() => {
  const nav = document.querySelector('.sidebar .nav');
  const trigger = document.getElementById('navCustomize');
  const key = () => state.user?.id ? 'hwasset.nav.v1:' + state.user.id : null;
  const groups = [];
  for (const node of nav.children) {
    if (node.classList.contains('nav-group')) {
      groups.push({ title: node, items: [] });
      continue;
    }
    const parent = node.matches('a[data-nav]') ? node : node.querySelector('.nav-parent[data-nav]');
    if (!parent || !groups.length) continue;
    const label = parent.querySelector('.nav-t');
    groups[groups.length - 1].items.push({
      node, parent, label: (label?.firstChild?.textContent || parent.textContent).trim(),
      children: Array.from(node.querySelectorAll('.nav-sub a[data-nav]')),
    });
  }
  const allowed = a => !a.classList.contains('hidden') && (!a.dataset.perm || canPerm(a.dataset.perm));
  const mark = (node, hide) => node.classList.toggle('nav-pref-off', hide);
  function read() {
    try {
      const saved = JSON.parse(localStorage.getItem(key()) || '[]');
      return new Set(Array.isArray(saved) ? saved.filter(k => typeof k === 'string') : []);
    } catch (_) { return new Set(); }
  }

  function dismiss() {
    if (document.querySelector('#sheetLayer.nav-pref-sheet')) closeSheet();
  }

  function apply() {
    dismiss();
    const hidden = key() ? read() : new Set();
    trigger.hidden = !key();
    for (const group of groups) {
      let visible = 0;
      for (const { node, parent, children } of group.items) {
        const show = allowed(parent) && !hidden.has(parent.dataset.nav);
        mark(node, !show);
        if (show) visible++;
        let childCount = 0;
        for (const child of children) {
          const on = allowed(child) && !hidden.has(child.dataset.nav);
          mark(child, !on);
          if (on) childCount++;
        }
        if (children.length) node.classList.toggle('nav-pref-leaf', !childCount);
      }
      mark(group.title, visible === 0);
    }
  }

  function open() {
    const account = key();
    if (!account) return;
    const hidden = read();
    const option = (link, text, parent) => `<label class="np-item">
      <input type="checkbox" data-option="${esc(link.dataset.nav)}" ${parent ? `data-parent="${esc(parent.dataset.nav)}"` : ''}>
      <span>${esc(text)}</span></label>`;
    const body = groups.map(group => {
      const items = group.items.filter(item => allowed(item.parent));
      if (!items.length) return '';
      const title = esc(group.title.textContent.trim());
      const rows = items.map(({ parent, label, children }) => {
        const subs = children.filter(allowed);
        return option(parent, label) + (subs.length ? `<div class="np-sub">${subs.map(a => option(a, a.textContent.trim(), parent)).join('')}</div>` : '');
      }).join('');
      return `<section class="np-group"><div class="np-header"><label><input type="checkbox" data-group aria-label="选择整组：${title}">${title}</label><small></small></div>
        <div class="np-grid">${rows}</div></section>`;
    }).join('');
    openSheet({
      title: '自定义导航', sub: '勾选要在左侧显示的菜单。仅对当前账号和浏览器生效。', maxWidth: '630px',
      body: `<div class="np-list">${body}</div>`,
      foot: `<button type="button" class="btn np-reset">恢复默认</button><span class="np-count" aria-live="polite"></span>
        <button type="button" class="btn" data-sheet-close>取消</button><button type="button" class="btn btn-primary np-save">保存</button>`,
      onMount(root) {
        root.classList.add('nav-pref-sheet');
        const card = root.querySelector('.modal-card');
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.setAttribute('aria-label', '自定义导航');
        const checks = Array.from(root.querySelectorAll('[data-option]'));
        const byName = new Map(checks.map(box => [box.dataset.option, box]));
        const sections = Array.from(root.querySelectorAll('.np-group'));
        for (const box of checks) box.checked = !hidden.has(box.dataset.option);
        function update() {
          for (const box of checks) {
            if (box.dataset.parent) box.disabled = !byName.get(box.dataset.parent).checked;
          }
          const selected = box => box.checked && !box.disabled;
          for (const section of sections) {
            const items = Array.from(section.querySelectorAll('[data-option]'));
            const n = items.filter(selected).length;
            const group = section.querySelector('[data-group]');
            group.checked = n === items.length;
            group.indeterminate = n > 0 && n < items.length;
            section.querySelector('small').textContent = `${n} / ${items.length}`;
          }
          root.querySelector('.np-count').textContent = `显示 ${checks.filter(selected).length} / ${checks.length} 项`;
        }
        root.addEventListener('change', e => {
          if (e.target.matches('[data-group]')) {
            e.target.closest('.np-group').querySelectorAll('[data-option]').forEach(box => { box.checked = e.target.checked; });
          }
          update();
        });
        root.querySelector('.np-reset').addEventListener('click', () => {
          checks.forEach(box => { box.checked = true; });
          update();
        });
        root.querySelector('.np-save').addEventListener('click', () => {
          if (key() !== account) { dismiss(); return; }
          const next = read();
          for (const box of checks) {
            if (box.checked) next.delete(box.dataset.option);
            else next.add(box.dataset.option);
          }
          try {
            if (next.size) localStorage.setItem(account, JSON.stringify([...next]));
            else localStorage.removeItem(account);
          } catch (_) { toast('无法保存，请允许浏览器使用本地存储'); return; }
          apply();
          trigger.focus();
          toast('导航已保存');
        });
        root.addEventListener('keydown', e => {
          if (e.key === 'Escape') { e.preventDefault(); dismiss(); trigger.focus(); }
          if (e.key !== 'Tab') return;
          const focusable = card.querySelectorAll('button:not(:disabled), input:not(:disabled)');
          const first = focusable[0], last = focusable[focusable.length - 1];
          if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
        });
        update();
        root.querySelector('[data-group]')?.focus({ preventScroll: true });
      },
    });
  }
  trigger.addEventListener('click', open);
  window.addEventListener('storage', e => { if (key() && (e.key === key() || e.key === null)) apply(); });
  return { apply, dismiss };
})();
