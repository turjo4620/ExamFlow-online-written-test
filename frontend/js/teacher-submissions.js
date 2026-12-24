document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['teacher', 'super_admin'], 'Submissions & Evaluations');
  if (!user) return;

  const exams = await api.get('/exams');
  const examSel = document.getElementById('filter-exam');
  examSel.innerHTML = '<option value="">All Examinations</option>' +
    exams.map((e) => `<option value="${e.id}">${escapeHtml(e.title)}</option>`).join('');

  examSel.onchange = loadSubmissions;
  document.getElementById('filter-status').onchange = loadSubmissions;
  await loadSubmissions();
});

async function loadSubmissions() {
  const examId = document.getElementById('filter-exam').value;
  const st = document.getElementById('filter-status').value;
  const qs = new URLSearchParams();
  if (examId) qs.set('exam_id', examId);
  if (st) qs.set('status', st);

  try {
    const subs = await api.get(`/teacher/submissions?${qs.toString()}`);
    const wrap = document.getElementById('submissions-table-wrap');
    if (!subs.length) {
      wrap.innerHTML = '<div class="empty-state">No submissions match the selected filters.</div>';
      return;
    }
    wrap.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Student</th><th>Examination</th><th>Pages</th><th>Submitted</th><th>Status</th><th>Score</th><th>Actions</th></tr>
          </thead>
          <tbody>
            ${subs.map((s) => `
              <tr>
                <td><strong>${escapeHtml(s.student_name)}</strong><div class="text-sm text-muted">${escapeHtml(s.student_id_number || s.student_email)}</div></td>
                <td><strong>${escapeHtml(s.exam_title)}</strong><div class="text-sm text-muted">${escapeHtml(s.exam_subject)}</div></td>
                <td>${s.image_count}</td>
                <td class="text-sm">${formatDateTime(s.submitted_at)}</td>
                <td>${statusBadge(s.status)}${(s.reopened_until && new Date(s.reopened_until) > new Date()) ? `<div class="text-sm" style="color:#6ee7b7;margin-top:3px;">Live until ${formatDateTime(s.reopened_until)}</div>` : ''}</td>
                <td>${s.obtained_marks !== null ? `<strong>${s.obtained_marks} / ${s.exam_total_marks}</strong> (${s.percentage}%)` : '—'}</td>
                <td>
                  <div class="flex gap-2">
                    <a class="btn btn-primary btn-sm" href="/pages/teacher-evaluate.html?submission_id=${s.id}">
                      ${s.is_published ? 'View / Update' : 'Evaluate'}
                    </a>
                    ${!s.is_published ? `<button class="btn btn-outline btn-sm" onclick="reopenSub(${s.id})">Reopen</button>` : ''}
                  </div>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function reopenSub(subId) {
  const input = prompt('Allow this student to access & submit this exam for how many minutes? (5–10080)', '60');
  if (input === null) return;
  const mins = Math.max(5, Math.min(10080, Math.round(Number(input) || 60)));
  try {
    await api.post(`/submissions/${subId}/reopen`, { extend_minutes: mins });
    showToast(`Exam reopened and live for this student for ${mins} minutes!`, 'success');
    await loadSubmissions();
  } catch (err) { showToast(err.message, 'error'); }
}
