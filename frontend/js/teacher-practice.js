document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['teacher', 'super_admin'], 'Practice Exam Analytics');
  if (!user) return;

  try {
    const exams = await api.get('/exams');
    const sel = document.getElementById('practice-exam-filter');
    exams.forEach((e) => {
      const opt = document.createElement('option');
      opt.value = String(e.id);
      opt.textContent = `${e.title} (${e.exam_type === 'mcq' ? 'MCQ' : 'Written'})`;
      sel.appendChild(opt);
    });
    sel.onchange = () => loadAnalytics(sel.value);
  } catch {}

  await loadAnalytics('');
});

async function loadAnalytics(examId) {
  try {
    const qs = examId ? `?exam_id=${encodeURIComponent(examId)}` : '';
    const data = await api.get(`/teacher/practice/analytics${qs}`);

    document.getElementById('practice-stats-grid').innerHTML = `
      <div class="stat-card"><div class="stat-label">Total Practice Attempts</div><div class="stat-value">${data.total_practice_attempts}</div></div>
      <div class="stat-card"><div class="stat-label">Students Practicing</div><div class="stat-value">${data.unique_students_practicing}</div></div>
      <div class="stat-card"><div class="stat-label">Exams Practiced</div><div class="stat-value">${data.unique_exams_practiced}</div></div>
      <div class="stat-card"><div class="stat-label">Avg Practice Score</div><div class="stat-value">${data.average_practice_percentage}%</div></div>
    `;

    const sWrap = document.getElementById('practice-summary-wrap');
    if (!data.summaries.length) {
      sWrap.innerHTML = '<div class="empty-state">No students have taken any practice exams yet.</div>';
    } else {
      sWrap.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Exam</th>
                <th>Attempts</th>
                <th>Official Marks</th>
                <th>Best Practice</th>
                <th>Latest Practice</th>
                <th>Average</th>
                <th>Last Practiced</th>
              </tr>
            </thead>
            <tbody>
              ${data.summaries.map((s) => `
                <tr>
                  <td><strong>${escapeHtml(s.student_name)}</strong><div class="text-sm text-muted">${escapeHtml(s.student_id_number || '')}</div></td>
                  <td><strong>${escapeHtml(s.exam_title)}</strong><div class="text-sm text-muted">${escapeHtml(s.subject)} • ${s.exam_type.toUpperCase()}</div></td>
                  <td><span class="badge badge-info">${s.attempt_count}x</span></td>
                  <td>${s.official_marks !== null ? `${s.official_marks} / ${s.total_max_marks}` : '—'}</td>
                  <td><strong>${s.best_marks} / ${s.total_max_marks}</strong> (${s.best_percentage}%)</td>
                  <td>${s.latest_marks} / ${s.total_max_marks}</td>
                  <td>${s.average_marks} / ${s.total_max_marks}</td>
                  <td class="text-sm">${formatDateTime(s.latest_attempt_at)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }

    const aWrap = document.getElementById('practice-attempts-wrap');
    if (!data.attempts.length) {
      aWrap.innerHTML = '<div class="empty-state">No practice attempt records found.</div>';
    } else {
      aWrap.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Exam</th>
                <th>Attempt #</th>
                <th>Marks</th>
                <th>Percentage</th>
                <th>Breakdown / Notes</th>
                <th>Submitted At</th>
              </tr>
            </thead>
            <tbody>
              ${data.attempts.map((a) => `
                <tr>
                  <td><strong>${escapeHtml(a.student_name)}</strong></td>
                  <td>${escapeHtml(a.exam_title)}</td>
                  <td><span class="badge badge-neutral">#${a.attempt_number}</span></td>
                  <td><strong>${a.total_obtained_marks} / ${a.total_max_marks}</strong></td>
                  <td>${a.percentage}%</td>
                  <td class="text-sm">${a.exam_type === 'mcq' ? `✓ ${a.correct_count} • ✗ ${a.wrong_count} • — ${a.unanswered_count}` : escapeHtml(a.notes || 'Self-practice')}</td>
                  <td class="text-sm">${formatDateTime(a.submitted_at)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}
