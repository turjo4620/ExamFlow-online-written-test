let allExams = [];
let currentFilter = 'active';

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['student'], 'Student Dashboard');
  if (!user) return;

  document.querySelectorAll('#exam-tabs .tab-btn').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('#exam-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      renderExams();
    };
  });

  try {
    const [exams, submissions, results] = await Promise.all([
      api.get('/exams'),
      api.get('/student/submissions'),
      api.get('/student/results'),
    ]);
    allExams = exams;

    const activeCount = exams.filter((e) => e.time_phase === 'active' && e.status === 'published').length;
    const upcomingCount = exams.filter((e) => e.time_phase === 'upcoming').length;
    const submittedCount = submissions.filter((s) => s.status !== 'in_progress').length;

    document.getElementById('student-stats').innerHTML = `
      <div class="stat-card"><div class="stat-label">Active Exams</div><div class="stat-value">${activeCount}</div></div>
      <div class="stat-card"><div class="stat-label">Upcoming Exams</div><div class="stat-value">${upcomingCount}</div></div>
      <div class="stat-card"><div class="stat-label">Submitted Sheets</div><div class="stat-value">${submittedCount}</div></div>
      <div class="stat-card"><div class="stat-label">Published Results</div><div class="stat-value">${results.length}</div></div>
    `;

    renderExams();
    renderSubmissions(submissions);
    renderResults(results);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

function renderExams() {
  const container = document.getElementById('exams-list');
  const filtered = currentFilter === 'all'
    ? allExams
    : allExams.filter((e) => e.time_phase === currentFilter);

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No ${currentFilter} examinations found.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Examination</th>
            <th>Subject</th>
            <th>Window</th>
            <th>Marks / Duration</th>
            <th>Phase</th>
            <th>My Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map((e) => `
            <tr>
              <td>
                <strong>${escapeHtml(e.title)}</strong>
                <div class="text-sm text-muted">${escapeHtml(e.department)} • ${escapeHtml(e.academic_year)}</div>
              </td>
              <td>${escapeHtml(e.subject)}</td>
              <td class="text-sm">
                <div>Start: ${formatDateTime(e.start_time)}</div>
                <div class="text-muted">End: ${formatDateTime(e.end_time)}</div>
              </td>
              <td><strong>${e.total_marks}</strong> marks<div class="text-sm text-muted">${e.duration_minutes} min</div></td>
              <td>${statusBadge(e.time_phase)}</td>
              <td>${e.my_submission_status ? statusBadge(e.my_submission_status) : '<span class="badge badge-neutral">Not started</span>'}</td>
              <td>
                <a class="btn btn-primary btn-sm" href="/pages/student-exam.html?exam_id=${e.id}">
                  ${e.my_submission_status === 'in_progress' ? 'Continue Upload' : (e.my_submission_status ? 'View Exam' : 'Open Exam')}
                </a>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function renderSubmissions(submissions) {
  const el = document.getElementById('submissions-list');
  if (!submissions.length) {
    el.innerHTML = '<div class="empty-state">You have not started any examinations yet.</div>';
    return;
  }
  el.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Exam</th><th>Pages</th><th>Status</th><th>Submitted</th></tr></thead>
        <tbody>
          ${submissions.slice(0, 6).map((s) => `
            <tr>
              <td><strong>${escapeHtml(s.exam_title)}</strong></td>
              <td>${s.image_count}</td>
              <td>${statusBadge(s.status)}</td>
              <td class="text-sm">${formatDateTime(s.submitted_at)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function renderResults(results) {
  const el = document.getElementById('results-preview');
  if (!results.length) {
    el.innerHTML = '<div class="empty-state">No published results yet.</div>';
    return;
  }
  el.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Exam</th><th>Score</th><th>Grade</th><th></th></tr></thead>
        <tbody>
          ${results.slice(0, 6).map((r) => `
            <tr>
              <td><strong>${escapeHtml(r.exam_title)}</strong><div class="text-sm text-muted">${escapeHtml(r.subject)}</div></td>
              <td><strong>${r.total_obtained_marks} / ${r.total_max_marks}</strong> (${r.percentage}%)</td>
              <td><span class="badge badge-success">${escapeHtml(r.grade || '—')}</span></td>
              <td><a class="btn btn-outline btn-sm" href="/pages/student-results.html?result_id=${r.result_id}">Details</a></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}
