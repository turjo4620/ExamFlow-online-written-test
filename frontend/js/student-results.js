let currentDetail = null;
let sheetIdx = 0;

document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['student'], 'Published Results');
  if (!user) return;

  try {
    const results = await api.get('/student/results');
    const wrap = document.getElementById('results-table-wrap');
    if (!results.length) {
      wrap.innerHTML = '<div class="empty-state">No results have been published yet.</div>';
      return;
    }
    wrap.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Examination</th><th>Subject</th><th>Exam Date</th><th>Marks</th><th>Percentage</th><th>Grade</th><th>Action</th></tr>
          </thead>
          <tbody>
            ${results.map((r) => `
              <tr>
                <td><strong>${escapeHtml(r.exam_title)}</strong></td>
                <td>${escapeHtml(r.subject)}</td>
                <td class="text-sm">${formatDateTime(r.exam_date)}</td>
                <td><strong>${r.total_obtained_marks} / ${r.total_max_marks}</strong></td>
                <td>${r.percentage}%</td>
                <td><span class="badge badge-success">${escapeHtml(r.grade || '—')}</span></td>
                <td><button class="btn btn-primary btn-sm" onclick="loadResultDetail(${r.result_id})">View Report</button></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;

    const urlId = new URLSearchParams(window.location.search).get('result_id');
    if (urlId) loadResultDetail(Number(urlId));
    else loadResultDetail(results[0].result_id);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function loadResultDetail(resultId) {
  try {
    currentDetail = await api.get(`/student/results/${resultId}`);
    document.getElementById('result-detail-section').style.display = 'block';

    document.getElementById('result-summary-card').innerHTML = `
      <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:14px;">
        <div>
          <h2 style="margin:0 0 4px;">${escapeHtml(currentDetail.exam_title)}</h2>
          <div class="text-sm text-muted">${escapeHtml(currentDetail.subject)} • Published ${formatDateTime(currentDetail.published_at)}</div>
        </div>
        <div class="flex gap-3 items-center">
          ${currentDetail.has_solution_paper ? `<button class="btn btn-success btn-sm" id="res-view-solution-btn">📘 View Solution PDF</button>` : ''}
          <div style="text-align:right;">
            <div style="font-size:1.6rem;font-weight:800;color:var(--primary);">${currentDetail.total_obtained_marks} / ${currentDetail.total_max_marks}</div>
            <div class="text-sm text-muted">${currentDetail.percentage}% • Grade ${escapeHtml(currentDetail.grade || '—')}</div>
          </div>
        </div>
      </div>`;
    const solBtn = document.getElementById('res-view-solution-btn');
    if (solBtn) {
      solBtn.onclick = async () => {
        try {
          const url = await api.fetchProtectedObjectUrl(`/exams/${currentDetail.exam_id}/solution-paper/file`);
          window.open(url, '_blank', 'noopener,noreferrer');
        } catch (e) { showToast(e.message, 'error'); }
      };
    }

    if (currentDetail.exam_type === 'mcq') {
      const mcqReview = await api.get(`/submissions/${currentDetail.submission_id}/mcq/review`);
      const qCard = document.getElementById('question-breakdown-card');
      qCard.innerHTML = `
        <h3 class="card-title mb-3">MCQ Answer Review (✓ ${mcqReview.correct_count} • ✗ ${mcqReview.wrong_count} • — ${mcqReview.unanswered_count})</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>#</th><th>Question</th><th>Yours / Correct</th><th>Marks</th></tr></thead>
            <tbody>
              ${mcqReview.review.map((r) => `
                <tr>
                  <td><strong>Q${r.question_number}</strong></td>
                  <td class="text-sm">${escapeHtml(r.question_text)}${r.explanation ? `<div class="text-muted"><em>${escapeHtml(r.explanation)}</em></div>` : ''}</td>
                  <td><span class="badge ${r.is_correct ? 'badge-success' : (r.selected_option ? 'badge-danger' : 'badge-neutral')}">${escapeHtml(r.selected_option || 'Skip')} / ${escapeHtml(r.correct_option)}</span></td>
                  <td><strong>${r.marks_awarded}</strong></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
      if (window.renderMathInElement) {
        try { renderMathInElement(qCard, { delimiters: [{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}], throwOnError: false }); } catch {}
      }
    } else {
      document.getElementById('question-breakdown-card').innerHTML = `
        <h3 class="card-title mb-3">Question-Wise Marks</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Question</th><th>Marks</th><th>Teacher Comment</th></tr></thead>
            <tbody>
              ${currentDetail.question_evaluations.map((q) => `
                <tr>
                  <td><strong>${escapeHtml(q.label)}</strong></td>
                  <td><strong>${q.awarded_marks}</strong> / ${q.max_marks}</td>
                  <td class="text-sm text-muted">${escapeHtml(q.comment || '—')}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }

    document.getElementById('teacher-feedback-card').innerHTML = `
      <h3 class="card-title mb-3">Teacher Feedback</h3>
      <div class="mb-3"><strong>Overall Comments:</strong><p class="text-sm text-muted" style="margin:4px 0;">${escapeHtml(currentDetail.overall_comments || 'No overall comments.')}</p></div>
      <div class="mb-3"><strong>Strengths:</strong><p class="text-sm text-muted" style="margin:4px 0;">${escapeHtml(currentDetail.strengths || '—')}</p></div>
      <div class="mb-3"><strong>Areas for Improvement:</strong><p class="text-sm text-muted" style="margin:4px 0;">${escapeHtml(currentDetail.areas_for_improvement || '—')}</p></div>
      <div><strong>Suggestions:</strong><p class="text-sm text-muted" style="margin:4px 0;">${escapeHtml(currentDetail.suggestions || '—')}</p></div>`;

    const sheetsCard = document.getElementById('annotated-sheets-card');
    if (currentDetail.show_annotated_sheets && currentDetail.images.length > 0) {
      sheetsCard.style.display = 'block';
      sheetIdx = 0;
      document.getElementById('res-prev-page').onclick = () => { if (sheetIdx > 0) { sheetIdx--; renderEvaluatedSheet(); } };
      document.getElementById('res-next-page').onclick = () => { if (sheetIdx < currentDetail.images.length - 1) { sheetIdx++; renderEvaluatedSheet(); } };
      await renderEvaluatedSheet();
    } else {
      sheetsCard.style.display = 'none';
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function renderEvaluatedSheet() {
  const imgMeta = currentDetail.images[sheetIdx];
  document.getElementById('res-page-label').textContent = `Page ${imgMeta.page_number} / ${currentDetail.images.length}`;
  const imgEl = document.getElementById('res-sheet-img');
  const canvas = document.getElementById('res-sheet-canvas');
  const url = await api.fetchProtectedObjectUrl(`/submissions/${currentDetail.submission_id}/images/${imgMeta.id}/file`);
  imgEl.onload = () => {
    canvas.width = imgEl.clientWidth;
    canvas.height = imgEl.clientHeight;
    const ann = currentDetail.annotations.find((a) => a.answer_image_id === imgMeta.id);
    drawAnnotationObjects(canvas, ann ? (ann.canvas_data.objects || []) : []);
  };
  imgEl.src = url;
}

function drawAnnotationObjects(canvas, objects) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  for (const obj of objects) {
    ctx.save();
    ctx.strokeStyle = obj.color || '#dc2626';
    ctx.fillStyle = obj.color || '#dc2626';
    ctx.lineWidth = obj.size || 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (obj.type === 'pen' || obj.type === 'highlighter') {
      if (obj.type === 'highlighter') { ctx.globalAlpha = 0.35; ctx.lineWidth = (obj.size || 4) * 4; }
      if (obj.points && obj.points.length > 1) {
        ctx.beginPath();
        ctx.moveTo(obj.points[0][0] * w, obj.points[0][1] * h);
        for (let i = 1; i < obj.points.length; i++) ctx.lineTo(obj.points[i][0] * w, obj.points[i][1] * h);
        ctx.stroke();
      }
    } else if (obj.type === 'rect') {
      ctx.strokeRect(obj.x1 * w, obj.y1 * h, (obj.x2 - obj.x1) * w, (obj.y2 - obj.y1) * h);
    } else if (obj.type === 'circle') {
      const rx = Math.abs(obj.x2 - obj.x1) * w / 2;
      const ry = Math.abs(obj.y2 - obj.y1) * h / 2;
      ctx.beginPath();
      ctx.ellipse((obj.x1 + obj.x2) * w / 2, (obj.y1 + obj.y2) * h / 2, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (obj.type === 'check') {
      const cx = obj.x * w, cy = obj.y * h, s = 18;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx - s, cy);
      ctx.lineTo(cx - s * 0.25, cy + s * 0.75);
      ctx.lineTo(cx + s, cy - s * 0.8);
      ctx.stroke();
    } else if (obj.type === 'cross') {
      const cx = obj.x * w, cy = obj.y * h, s = 14;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx - s, cy - s); ctx.lineTo(cx + s, cy + s);
      ctx.moveTo(cx + s, cy - s); ctx.lineTo(cx - s, cy + s);
      ctx.stroke();
    } else if (obj.type === 'text') {
      ctx.font = `bold ${Math.max(14, (obj.size || 3) * 5)}px Inter, sans-serif`;
      ctx.fillText(obj.text || '', obj.x * w, obj.y * h);
    }
    ctx.restore();
  }
}
