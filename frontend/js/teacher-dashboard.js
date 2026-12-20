document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['teacher', 'super_admin'], 'Teacher Dashboard');
  if (!user) return;

  try {
    const [exams, submissions] = await Promise.all([
      api.get('/exams'),
      api.get('/teacher/submissions'),
    ]);

    const pending = submissions.filter((s) => ['submitted', 'evaluating'].includes(s.status));
    const published = submissions.filter((s) => s.is_published);

    document.getElementById('teacher-stats').innerHTML = `
      <div class="stat-card"><div class="stat-label">Total Exams</div><div class="stat-value">${exams.length}</div></div>
      <div class="stat-card"><div class="stat-label">Total Submissions</div><div class="stat-value">${submissions.length}</div></div>
      <div class="stat-card"><div class="stat-label">Pending Evaluations</div><div class="stat-value" style="color:var(--warning);">${pending.length}</div></div>
      <div class="stat-card"><div class="stat-label">Published Results</div><div class="stat-value" style="color:var(--success);">${published.length}</div></div>
    `;

    const pWrap = document.getElementById('pending-evals-wrap');
    if (!pending.length) {
      pWrap.innerHTML = '<div class="empty-state">All submitted answer sheets have been evaluated!</div>';
    } else {
      pWrap.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Student</th><th>Exam</th><th>Pages</th><th>Action</th></tr></thead>
            <tbody>
              ${pending.slice(0, 8).map((s) => `
                <tr>
                  <td><strong>${escapeHtml(s.student_name)}</strong><div class="text-sm text-muted">${escapeHtml(s.student_id_number || '')}</div></td>
                  <td>${escapeHtml(s.exam_title)}</td>
                  <td>${s.image_count}</td>
                  <td><a class="btn btn-primary btn-sm" href="/pages/teacher-evaluate.html?submission_id=${s.id}">Evaluate</a></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }

    const eWrap = document.getElementById('teacher-exams-preview');
    if (!exams.length) {
      eWrap.innerHTML = '<div class="empty-state">No examinations created yet. Click "+ Manage / Create Exam" to get started.</div>';
    } else {
      eWrap.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Title</th><th>Status</th><th>Submissions</th><th>Paper</th></tr></thead>
            <tbody>
              ${exams.slice(0, 8).map((e) => `
                <tr>
                  <td><strong>${escapeHtml(e.title)}</strong><div class="text-sm text-muted">${escapeHtml(e.subject)}</div></td>
                  <td>${statusBadge(e.status)}</td>
                  <td>${e.submission_count}</td>
                  <td>${e.has_question_paper ? '<span class="badge badge-success">Uploaded</span>' : '<span class="badge badge-warning">Missing</span>'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
});
