/**
 * ExamFlow Shared UI Utilities: Theme Toggle, Role Sidebar, Toasts, Confirm Dialog, Notifications
 */
(function initTheme() {
  const saved = localStorage.getItem('examflow_theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
})();

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('examflow_theme', next);
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) btn.textContent = next === 'dark' ? '☀️ Light' : '🌙 Dark';
}

function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function confirmDialog(title, message, confirmLabel = 'Confirm') {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal" style="max-width:440px;">
        <div class="modal-header"><h3 class="card-title">${escapeHtml(title)}</h3></div>
        <div class="modal-body"><p style="margin:0;">${escapeHtml(message)}</p></div>
        <div class="modal-footer">
          <button class="btn btn-outline" id="cd-cancel">Cancel</button>
          <button class="btn btn-primary" id="cd-ok">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>`;
    document.body.appendChild(backdrop);
    backdrop.querySelector('#cd-cancel').onclick = () => { backdrop.remove(); resolve(false); };
    backdrop.querySelector('#cd-ok').onclick = () => { backdrop.remove(); resolve(true); };
  });
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function statusBadge(status) {
  const map = {
    draft: 'badge-neutral',
    published: 'badge-success',
    closed: 'badge-danger',
    upcoming: 'badge-info',
    active: 'badge-success',
    completed: 'badge-neutral',
    in_progress: 'badge-warning',
    submitted: 'badge-info',
    evaluating: 'badge-warning',
    evaluated: 'badge-primary',
  };
  const cls = map[status] || 'badge-neutral';
  return `<span class="badge ${cls}">${escapeHtml(String(status || '').replace(/_/g, ' '))}</span>`;
}

function roleDashboardUrl(role) {
  if (role === 'super_admin') return '/pages/admin-dashboard.html';
  if (role === 'teacher') return '/pages/teacher-dashboard.html';
  return '/pages/student-dashboard.html';
}

async function initProtectedPage(allowedRoles, pageTitle) {
  const token = AuthStore.getToken();
  if (!token) {
    window.location.href = '/pages/login.html';
    return null;
  }
  let user = AuthStore.getUser();
  try {
    user = await api.get('/auth/me');
    AuthStore.setUser(user);
  } catch {
    AuthStore.clear();
    window.location.href = '/pages/login.html';
    return null;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    window.location.href = roleDashboardUrl(user.role);
    return null;
  }

  renderAppChrome(user, pageTitle);
  loadNotificationsBell();
  return user;
}

function renderAppChrome(user, pageTitle) {
  const navMap = {
    student: [
      { label: 'Dashboard', href: '/pages/student-dashboard.html', icon: '📊' },
      { label: 'Practice Exams', href: '/pages/student-practice.html', icon: '🔁' },
      { label: 'Published Results', href: '/pages/student-results.html', icon: '🎓' },
      { label: 'My Profile', href: '/pages/profile.html', icon: '👤' },
    ],
    teacher: [
      { label: 'Dashboard', href: '/pages/teacher-dashboard.html', icon: '📊' },
      { label: 'Examinations', href: '/pages/teacher-exams.html', icon: '📝' },
      { label: 'Submissions & Grading', href: '/pages/teacher-submissions.html', icon: '✍️' },
      { label: 'Practice Analytics', href: '/pages/teacher-practice.html', icon: '📈' },
      { label: 'My Profile', href: '/pages/profile.html', icon: '👤' },
    ],
    super_admin: [
      { label: 'Admin Dashboard', href: '/pages/admin-dashboard.html', icon: '🛡️' },
      { label: 'All Examinations', href: '/pages/teacher-exams.html', icon: '📝' },
      { label: 'All Submissions', href: '/pages/teacher-submissions.html', icon: '📂' },
      { label: 'Practice Analytics', href: '/pages/teacher-practice.html', icon: '📈' },
      { label: 'My Profile', href: '/pages/profile.html', icon: '👤' },
    ],
  };

  const links = navMap[user.role] || [];
  const currentPath = window.location.pathname;
  const sidebar = document.getElementById('app-sidebar');
  if (sidebar) {
    sidebar.innerHTML = `
      <div class="sidebar-brand">
        <img src="/assets/logo.svg" alt="ExamFlow"/>
        <span>ExamFlow</span>
      </div>
      <nav class="sidebar-nav">
        ${links.map((item) => `
          <a class="nav-item ${currentPath.endsWith(item.href) ? 'active' : ''}" href="${item.href}">
            <span>${item.icon}</span> <span>${item.label}</span>
          </a>`).join('')}
      </nav>
      <div class="sidebar-footer">
        <div class="text-sm" style="font-weight:600;">${escapeHtml(user.full_name)}</div>
        <div class="text-sm text-muted">${escapeHtml(user.role.replace('_', ' ').toUpperCase())}</div>
        <button class="btn btn-outline btn-sm mt-3" id="logout-btn">Sign Out</button>
      </div>`;
    sidebar.querySelector('#logout-btn').onclick = async () => {
      try { await api.post('/auth/logout'); } catch {}
      AuthStore.clear();
      window.location.href = '/pages/login.html';
    };
  }

  const topbar = document.getElementById('app-topbar');
  if (topbar) {
    const isDark = (document.documentElement.getAttribute('data-theme') || 'light') === 'dark';
    topbar.innerHTML = `
      <div class="topbar-left">
        <button class="menu-toggle" id="sidebar-toggle">☰</button>
        <h1 class="topbar-title">${escapeHtml(pageTitle)}</h1>
      </div>
      <div class="topbar-right">
        <div class="notif-wrapper">
          <button class="btn btn-outline btn-sm" id="notif-bell-btn">🔔 <span id="notif-count" class="notif-badge">0</span></button>
          <div class="notif-dropdown" id="notif-dropdown"></div>
        </div>
        <button class="btn btn-outline btn-sm" id="theme-toggle-btn">${isDark ? '☀️ Light' : '🌙 Dark'}</button>
      </div>`;
    topbar.querySelector('#theme-toggle-btn').onclick = toggleTheme;
    topbar.querySelector('#sidebar-toggle').onclick = () => {
      document.getElementById('app-sidebar')?.classList.toggle('open');
    };
    topbar.querySelector('#notif-bell-btn').onclick = (e) => {
      e.stopPropagation();
      document.getElementById('notif-dropdown')?.classList.toggle('open');
    };
    document.addEventListener('click', () => {
      document.getElementById('notif-dropdown')?.classList.remove('open');
    });
  }
}

async function loadNotificationsBell() {
  try {
    const [items, countObj] = await Promise.all([
      api.get('/notifications?limit=15'),
      api.get('/notifications/unread-count'),
    ]);
    const badge = document.getElementById('notif-count');
    if (badge) {
      if (countObj.unread_count > 0) {
        badge.textContent = countObj.unread_count;
        badge.style.display = 'inline-flex';
      } else {
        badge.style.display = 'none';
      }
    }
    const dd = document.getElementById('notif-dropdown');
    if (dd) {
      dd.innerHTML = `
        <div class="flex items-center justify-between" style="padding:10px 14px;border-bottom:1px solid var(--border);">
          <strong class="text-sm">Notifications</strong>
          <button class="btn btn-outline btn-sm" id="mark-all-read-btn" style="padding:3px 8px;font-size:0.74rem;">Mark all read</button>
        </div>
        ${items.length === 0
          ? '<div class="empty-state" style="padding:22px;">No notifications yet.</div>'
          : items.map((n) => `
            <div class="notif-item ${n.is_read ? '' : 'unread'}" data-id="${n.id}" data-link="${escapeHtml(n.link || '')}">
              <div style="font-weight:600;font-size:0.86rem;">${escapeHtml(n.title)}</div>
              <div class="text-sm text-muted">${escapeHtml(n.message)}</div>
              <div class="text-muted" style="font-size:0.72rem;margin-top:4px;">${formatDateTime(n.created_at)}</div>
            </div>`).join('')}`;
      dd.querySelector('#mark-all-read-btn').onclick = async (e) => {
        e.stopPropagation();
        await api.post('/notifications/read-all');
        loadNotificationsBell();
      };
      dd.querySelectorAll('.notif-item').forEach((el) => {
        el.onclick = async () => {
          const id = el.dataset.id;
          await api.patch(`/notifications/${id}/read`, {});
          if (el.dataset.link && /^\/(?!\/)/.test(el.dataset.link)) window.location.href = el.dataset.link;
          else loadNotificationsBell();
        };
      });
    }
  } catch { /* ignore silently */ }
}
