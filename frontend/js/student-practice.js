let practiceExams = [];
let activePracticeExam = null;
let practiceMcqQuestions = [];
const practiceSelected = new Map();

function renderMathSafe(el) {
  if (window.renderMathInElement && el) {
    try {
      renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
        ],
        throwOnError: false,
      });
    } catch {}
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['student'], 'Practice Exams');
  if (!user) return;
  await loadPracticeDashboard();
});

async function loadPracticeDashboard() {
  try {
    const [exams, attempts] = await Promise.all([
      api.get('/student/practice/exams'),
      api.get('/student/practice/attempts'),
    ]);
    practiceExams = exams;
    renderPracticeExams(exams);
    renderPracticeHistory(attempts);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderPracticeExams(exams) {
  const wrap = document.getElementById('practice-exams-wrap');
  if (!exams.length) {
    wrap.innerHTML = '<div class="empty-state">Complete any live exam first — once you submit, it automatically appears here for unlimited practice.</div>';
    return;
  }
  wrap.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Examination</th>
            <th>Type</th>
            <th>Official Score</th>
            <th>Practice Attempts</th>
            <th>Best Practice</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${exams.map((e) => `
            <tr>
              <td>
                <strong>${escapeHtml(e.exam_title)}</strong>
                <div class="text-sm text-muted">${escapeHtml(e.subject)} • ${e.question_count} Qs • ${e.total_marks} Marks</div>
              </td>
              <td><span class="badge ${e.exam_type === 'mcq' ? 'badge-primary' : 'badge-neutral'}">${e.exam_type === 'mcq' ? 'MCQ' : 'Written'}</span></td>
              <td>${e.official_obtained_marks !== null ? `<strong>${e.official_obtained_marks} / ${e.total_marks}</strong> (${e.official_percentage}%)` : '<span class="text-muted">Pending</span>'}</td>
              <td><strong>${e.practice_attempt_count}</strong> time${e.practice_attempt_count === 1 ? '' : 's'}</td>
              <td>${e.best_practice_marks !== null ? `<strong>${e.best_practice_marks} / ${e.total_marks}</strong> (${e.best_practice_percentage}%)` : '—'}</td>
              <td>
                <div class="flex gap-2" style="flex-wrap:wrap;">
                  <button class="btn btn-primary btn-sm" onclick="startPractice(${e.exam_id})">🔁 Practice Now</button>
                  ${e.has_solution_paper ? `<button class="btn btn-success btn-sm" onclick="openSolPdf(${e.exam_id})">📘 Solution PDF</button>` : ''}
                </div>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function renderPracticeHistory(attempts) {
  const wrap = document.getElementById('practice-history-wrap');
  if (!attempts.length) {
    wrap.innerHTML = '<div class="empty-state">No practice attempts yet. Click "Practice Now" above to begin.</div>';
    return;
  }
  wrap.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>Exam</th><th>Attempt #</th><th>Type</th><th>Score</th><th>Breakdown</th><th>Date</th></tr>
        </thead>
        <tbody>
          ${attempts.map((a) => `
            <tr>
              <td><strong>${escapeHtml(a.exam_title)}</strong><div class="text-sm text-muted">${escapeHtml(a.subject)}</div></td>
              <td><span class="badge badge-info">#${a.attempt_number}</span></td>
              <td><span class="badge badge-neutral">${escapeHtml(a.exam_type.toUpperCase())}</span></td>
              <td><strong>${a.total_obtained_marks} / ${a.total_max_marks}</strong> (${a.percentage}%)</td>
              <td class="text-sm">${a.exam_type === 'mcq' ? `✓ ${a.correct_count} • ✗ ${a.wrong_count} • — ${a.unanswered_count}` : escapeHtml(a.notes || 'Self-practice')}</td>
              <td class="text-sm">${formatDateTime(a.submitted_at)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

async function openSolPdf(examId) {
  try {
    const url = await api.fetchProtectedObjectUrl(`/exams/${examId}/solution-paper/file`);
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function startPractice(examId) {
  activePracticeExam = practiceExams.find((x) => x.exam_id === examId);
  if (!activePracticeExam) return;
  const runner = document.getElementById('practice-runner-section');
  runner.style.display = 'block';
  runner.scrollIntoView({ behavior: 'smooth', block: 'start' });

  if (activePracticeExam.exam_type === 'mcq') {
    await startMcqPractice(runner, activePracticeExam);
  } else {
    renderWrittenPractice(runner, activePracticeExam);
  }
}

async function startMcqPractice(runner, exam) {
  practiceSelected.clear();
  runner.innerHTML = '<div class="card"><div class="spinner"></div></div>';
  try {
    practiceMcqQuestions = await api.get(`/student/practice/exams/${exam.exam_id}/mcq/questions`);
    if (!practiceMcqQuestions.length) {
      runner.innerHTML = '<div class="card"><div class="empty-state">No MCQ questions available for practice.</div></div>';
      return;
    }

    runner.innerHTML = `
      <div class="card mb-3" style="border-left:4px solid #4f46e5;">
        <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:10px;">
          <div>
            <h3 class="card-title" style="margin:0 0 4px;">🔁 Practice Attempt #${exam.practice_attempt_count + 1}: ${escapeHtml(exam.exam_title)}</h3>
            <div class="text-sm text-muted">Practice mode — your official exam score will NOT change. Selecting an option locks it for this attempt.</div>
          </div>
          <button class="btn btn-outline btn-sm" onclick="document.getElementById('practice-runner-section').style.display='none'">Close</button>
        </div>
      </div>
      ${practiceMcqQuestions.map((q) => {
        const opts = [['A', q.option_a], ['B', q.option_b], ['C', q.option_c], ['D', q.option_d]];
        return `
          <div class="card mb-3">
            <div class="card-header" style="margin-bottom:8px;">
              <div>
                <span class="badge badge-primary" style="margin-right:8px;">Q${q.question_number}</span>
                <span class="text-sm text-muted">+${q.marks}${q.negative_marks > 0 ? ` • −${q.negative_marks} neg` : ''}</span>
              </div>
              <span class="badge badge-neutral" id="p-lock-${q.id}">Select Once (Locks)</span>
            </div>
            <div class="mb-3" style="font-weight:600;white-space:pre-wrap;">${escapeHtml(q.question_text)}</div>
            <div style="display:grid;gap:8px;">
              ${opts.map(([l, t]) => `
                <label class="p-opt-label" style="display:flex;align-items:flex-start;gap:10px;padding:10px 14px;border:1.5px solid var(--border);border-radius:8px;cursor:pointer;background:var(--surface-alt);">
                  <input type="radio" name="p_mcq_${q.id}" value="${l}" data-qid="${q.id}" style="margin-top:3px;"/>
                  <span><strong>${l}.</strong> ${escapeHtml(t)}</span>
                </label>`).join('')}
            </div>
          </div>`;
      }).join('')}
      <div class="card">
        <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:12px;">
          <strong id="p-answered-cnt">0 / ${practiceMcqQuestions.length} answered</strong>
          <button class="btn btn-success" id="p-submit-btn">Submit Practice Attempt</button>
        </div>
      </div>`;

    runner.querySelectorAll('input[type="radio"]').forEach((radio) => {
      radio.onchange = () => {
        const qid = Number(radio.dataset.qid);
        if (practiceSelected.has(qid)) return;
        practiceSelected.set(qid, radio.value);
        runner.querySelectorAll(`input[name="p_mcq_${qid}"]`).forEach((r) => {
          r.disabled = true;
          const lbl = r.closest('.p-opt-label');
          if (lbl) {
            lbl.style.cursor = 'not-allowed';
            if (r.checked) {
              lbl.style.borderColor = 'var(--primary)';
              lbl.style.background = 'rgba(79,70,229,0.10)';
            } else {
              lbl.style.opacity = '0.55';
            }
          }
        });
        const badge = document.getElementById(`p-lock-${qid}`);
        if (badge) {
          badge.className = 'badge badge-success';
          badge.textContent = `🔒 Locked (${radio.value})`;
        }
        document.getElementById('p-answered-cnt').textContent = `${practiceSelected.size} / ${practiceMcqQuestions.length} answered`;
      };
    });

    document.getElementById('p-submit-btn').onclick = async () => {
      const btn = document.getElementById('p-submit-btn');
      btn.disabled = true;
      btn.textContent = 'Grading...';
      try {
        const answers = practiceMcqQuestions.map((q) => ({
          mcq_question_id: q.id,
          selected_option: practiceSelected.get(q.id) || null,
        }));
        const res = await api.post(`/student/practice/exams/${exam.exam_id}/mcq/submit`, { answers });
        showToast(`Practice Attempt #${res.attempt_number}: ${res.total_obtained_marks}/${res.total_max_marks} (${res.percentage}%)`, 'success');
        renderPracticeResult(runner, res);
        await loadPracticeDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Submit Practice Attempt';
      }
    };
    renderMathSafe(runner);
  } catch (err) {
    runner.innerHTML = `<div class="card"><div class="empty-state">${escapeHtml(err.message)}</div></div>`;
  }
}

function renderPracticeResult(runner, data) {
  runner.innerHTML = `
    <div class="card mb-3" style="border-left:4px solid #16a34a;">
      <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:12px;">
        <div>
          <h3 class="card-title" style="margin:0 0 6px;">✅ Practice Attempt #${data.attempt_number} Complete — ${escapeHtml(data.exam_title)}</h3>
          <div class="flex gap-2" style="flex-wrap:wrap;">
            <span class="badge badge-success">✓ Correct: ${data.correct_count}</span>
            <span class="badge badge-danger">✗ Wrong: ${data.wrong_count}</span>
            <span class="badge badge-neutral">— Skipped: ${data.unanswered_count}</span>
          </div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:1.6rem;font-weight:800;color:var(--primary);">${data.total_obtained_marks} / ${data.total_max_marks}</div>
          <div class="text-sm text-muted">${data.percentage}% • Grade ${escapeHtml(data.grade)}</div>
        </div>
      </div>
      <div class="flex gap-2 mt-3" style="flex-wrap:wrap;">
        <button class="btn btn-primary btn-sm" id="p-show-key-btn">🔑 Show Answer Key</button>
        <button class="btn btn-outline btn-sm" onclick="startPractice(${data.exam_id})">🔁 Practice Again</button>
        ${data.has_solution_paper ? `<button class="btn btn-success btn-sm" onclick="openSolPdf(${data.exam_id})">📘 Show Answer / Solution PDF</button>` : ''}
      </div>
    </div>
    <div id="p-answer-key-panel" style="display:none;">
      ${data.review.map((r) => {
        const col = r.selected_option === null ? 'var(--border)' : (r.is_correct ? '#16a34a' : '#dc2626');
        const opts = [['A', r.option_a], ['B', r.option_b], ['C', r.option_c], ['D', r.option_d]];
        return `
          <div class="card mb-2" style="border-left:4px solid ${col};">
            <strong>Q${r.question_number}. ${escapeHtml(r.question_text)}</strong>
            <div class="text-sm mt-2" style="display:grid;gap:4px;">
              ${opts.map(([l, t]) => {
                const isCorr = l === r.correct_option;
                const isSel = l === r.selected_option;
                const bg = isCorr ? 'rgba(22,163,74,0.12)' : (isSel ? 'rgba(220,38,38,0.1)' : 'transparent');
                return `<div style="padding:4px 8px;border-radius:6px;background:${bg};"><strong>${l}.</strong> ${escapeHtml(t)}${isCorr ? ' <strong style="color:#16a34a;">✓ Correct</strong>' : ''}${isSel && !isCorr ? ' <strong style="color:#dc2626;">✗ Yours</strong>' : ''}</div>`;
              }).join('')}
            </div>
            ${r.explanation ? `<div class="text-sm mt-2" style="padding:6px 10px;background:var(--surface-alt);border-radius:6px;"><strong>Explanation:</strong> ${escapeHtml(r.explanation)}</div>` : ''}
          </div>`;
      }).join('')}
    </div>`;

  const kBtn = document.getElementById('p-show-key-btn');
  const kPanel = document.getElementById('p-answer-key-panel');
  kBtn.onclick = () => {
    const h = kPanel.style.display === 'none';
    kPanel.style.display = h ? 'block' : 'none';
    kBtn.textContent = h ? 'Hide Answer Key' : '🔑 Show Answer Key';
    if (h) renderMathSafe(kPanel);
  };
}

function renderWrittenPractice(runner, exam) {
  runner.innerHTML = `
    <div class="card" style="border-left:4px solid #4f46e5;">
      <div class="flex justify-between items-center mb-3" style="flex-wrap:wrap;gap:10px;">
        <h3 class="card-title" style="margin:0;">🔁 Written Practice: ${escapeHtml(exam.exam_title)}</h3>
        <button class="btn btn-outline btn-sm" onclick="document.getElementById('practice-runner-section').style.display='none'">Close</button>
      </div>
      <div class="flex gap-2 mb-3" style="flex-wrap:wrap;">
        ${exam.has_question_paper ? `<button class="btn btn-primary btn-sm" onclick="openQP(${exam.exam_id})">📄 Open Question Paper PDF</button>` : ''}
        ${exam.has_solution_paper ? `<button class="btn btn-success btn-sm" onclick="openSolPdf(${exam.exam_id})">📘 Open Solution PDF</button>` : ''}
      </div>
      <form id="written-practice-form">
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Self-Assessed Marks (out of ${exam.total_marks})</label>
            <input class="form-control" type="number" step="0.5" min="0" max="${exam.total_marks}" id="wp-marks" placeholder="Optional"/>
          </div>
          <div class="form-group">
            <label class="form-label">Notes</label>
            <input class="form-control" id="wp-notes" placeholder="e.g. Solved again in 25 min"/>
          </div>
        </div>
        <button class="btn btn-success btn-sm" type="submit">Save Practice Attempt #${exam.practice_attempt_count + 1}</button>
      </form>
    </div>`;

  document.getElementById('written-practice-form').onsubmit = async (ev) => {
    ev.preventDefault();
    const rawM = document.getElementById('wp-marks').value;
    try {
      const resp = await api.post(`/student/practice/exams/${exam.exam_id}/written/complete`, {
        self_marks: rawM !== '' ? Number(rawM) : null,
        notes: document.getElementById('wp-notes').value.trim() || null,
      });
      showToast(`Saved written practice attempt #${resp.attempt_number}!`, 'success');
      runner.style.display = 'none';
      await loadPracticeDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
}

async function openQP(examId) {
  try {
    const url = await api.fetchProtectedObjectUrl(`/exams/${examId}/question-paper/file`);
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch (err) {
    showToast(err.message, 'error');
  }
}
