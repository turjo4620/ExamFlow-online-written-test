document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['super_admin'], 'Super Admin Dashboard');
  if (!user) return;

  document.getElementById('open-create-user-btn').onclick = () =>
    document.getElementById('create-user-modal').classList.add('open');
  document.getElementById('user-role-filter').onchange = loadUsers;
  document.getElementById('user-search').oninput = debounce(loadUsers, 300);
  document.getElementById('refresh-logs-btn').onclick = loadLogs;

  document.getElementById('create-user-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/users', {
        full_name: document.getElementById('cu-name').value.trim(),
        role: document.getElementById('cu-role').value,
        email: document.getElementById('cu-email').value.trim(),
        password: document.getElementById('cu-password').value,
        designation: document.getElementById('cu-designation').value.trim() || null,
        department: document.getElementById('cu-dept').value.trim() || null,
        assigned_subjects: document.getElementById('cu-subjects').value.trim() || null,
      });
      showToast('Account created successfully.', 'success');
      e.target.reset();
      document.getElementById('create-user-modal').classList.remove('open');
      await Promise.all([loadStats(), loadUsers(), loadLogs()]);
    } catch (err) { showToast(err.message, 'error'); }
  };

  await Promise.all([loadStats(), loadUsers(), loadLogs()]);
});

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

async function loadStats() {
  const s = await api.get('/admin/dashboard');
  document.getElementById('admin-stats').innerHTML = `
    <div class="stat-card"><div class="stat-label">Total Students</div><div class="stat-value">${s.total_students}</div></div>
    <div class="stat-card"><div class="stat-label">Total Teachers</div><div class="stat-value">${s.total_teachers}</div></div>
    <div class="stat-card"><div class="stat-label">Total Exams</div><div class="stat-value">${s.total_exams}</div><div class="stat-sub">${s.active_exams} published</div></div>
    <div class="stat-card"><div class="stat-label">Total Submissions</div><div class="stat-value">${s.total_submissions}</div></div>
    <div class="stat-card"><div class="stat-label">Published Results</div><div class="stat-value" style="color:var(--success);">${s.published_results}</div></div>
    <div class="stat-card"><div class="stat-label">Pending Evaluations</div><div class="stat-value" style="color:var(--warning);">${s.pending_evaluations}</div></div>
  `;
}

async function loadUsers() {
  const role = document.getElementById('user-role-filter').value;
  const search = document.getElementById('user-search').value.trim();
  const qs = new URLSearchParams({ page_size: '50' });
  if (role) qs.set('role', role);
  if (search) qs.set('search', search);

  const data = await api.get(`/admin/users?${qs.toString()}`);
  const wrap = document.getElementById('users-table-wrap');
  if (!data.items.length) {
    wrap.innerHTML = '<div class="empty-state">No users found.</div>';
    return;
  }
  wrap.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>User</th><th>Role</th><th>Profile Details</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          ${data.items.map((u) => {
            const details = u.student_profile
              ? `ID: ${escapeHtml(u.student_profile.student_id_number)} • ${escapeHtml(u.student_profile.department)}`
              : (u.teacher_profile ? `${escapeHtml(u.teacher_profile.designation || 'Faculty')} • ${escapeHtml(u.teacher_profile.assigned_subjects || '—')}` : 'Platform Administrator');
            return `
              <tr>
                <td><strong>${escapeHtml(u.full_name)}</strong><div class="text-sm text-muted">${escapeHtml(u.email)}</div></td>
                <td><span class="badge badge-primary">${escapeHtml(u.role.replace('_', ' '))}</span></td>
                <td class="text-sm text-muted">${details}</td>
                <td>${u.is_active ? '<span class="badge badge-success">Active</span>' : '<span class="badge badge-danger">Inactive</span>'}</td>
                <td>
                  <button class="btn btn-outline btn-sm" onclick="toggleUserActive(${u.id}, ${!u.is_active})">
                    ${u.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                </td>
              </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
}

async function toggleUserActive(userId, nextActive) {
  try {
    await api.patch(`/admin/users/${userId}`, { is_active: nextActive });
    showToast(`Account ${nextActive ? 'activated' : 'deactivated'}.`, 'success');
    await Promise.all([loadStats(), loadUsers(), loadLogs()]);
  } catch (err) { showToast(err.message, 'error'); }
}

async function loadLogs() {
  const logs = await api.get('/admin/activity-logs?limit=30');
  const wrap = document.getElementById('activity-logs-wrap');
  if (!logs.length) {
    wrap.innerHTML = '<div class="empty-state">No system activity recorded yet.</div>';
    return;
  }
  wrap.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Details</th></tr></thead>
        <tbody>
          ${logs.map((l) => `
            <tr>
              <td class="text-sm">${formatDateTime(l.created_at)}</td>
              <td class="text-sm"><strong>${escapeHtml(l.user_name || 'System')}</strong></td>
              <td><span class="badge badge-neutral">${escapeHtml(l.action)}</span></td>
              <td class="text-sm text-muted">${escapeHtml(l.details || '—')}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}
