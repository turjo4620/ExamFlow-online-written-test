document.addEventListener('DOMContentLoaded', async () => {
  const user = await initProtectedPage(['student', 'teacher', 'super_admin'], 'My Profile & Security');
  if (!user) return;

  document.getElementById('p-full-name').value = user.full_name || '';
  document.getElementById('p-email').value = user.email || '';

  const extra = document.getElementById('role-specific-fields');
  if (user.role === 'student' && user.student_profile) {
    const sp = user.student_profile;
    extra.innerHTML = `
      <div class="form-row">
        <div class="form-group"><label class="form-label">Student ID</label><input class="form-control" value="${escapeHtml(sp.student_id_number)}" disabled/></div>
        <div class="form-group"><label class="form-label">Phone</label><input class="form-control" id="p-phone" value="${escapeHtml(sp.phone || '')}"/></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Institution</label><input class="form-control" id="p-institution" value="${escapeHtml(sp.institution)}"/></div>
        <div class="form-group"><label class="form-label">Department</label><input class="form-control" id="p-department" value="${escapeHtml(sp.department)}"/></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Academic Year</label><input class="form-control" id="p-year" value="${escapeHtml(sp.academic_year)}"/></div>
        <div class="form-group"><label class="form-label">Section</label><input class="form-control" id="p-section" value="${escapeHtml(sp.section)}"/></div>
      </div>`;
  } else if (user.role === 'teacher' && user.teacher_profile) {
    const tp = user.teacher_profile;
    extra.innerHTML = `
      <div class="form-group"><label class="form-label">Designation</label><input class="form-control" id="p-designation" value="${escapeHtml(tp.designation || '')}"/></div>
      <div class="form-group"><label class="form-label">Department</label><input class="form-control" id="p-department" value="${escapeHtml(tp.department || '')}"/></div>
      <div class="form-group"><label class="form-label">Assigned Subjects</label><input class="form-control" id="p-subjects" value="${escapeHtml(tp.assigned_subjects || '')}"/></div>`;
  }

  document.getElementById('profile-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = { full_name: document.getElementById('p-full-name').value.trim() };
    if (user.role === 'student') {
      payload.phone = document.getElementById('p-phone')?.value.trim() || null;
      payload.institution = document.getElementById('p-institution')?.value.trim();
      payload.department = document.getElementById('p-department')?.value.trim();
      payload.academic_year = document.getElementById('p-year')?.value.trim();
      payload.section = document.getElementById('p-section')?.value.trim();
    } else if (user.role === 'teacher') {
      payload.designation = document.getElementById('p-designation')?.value.trim() || null;
      payload.department = document.getElementById('p-department')?.value.trim() || null;
      payload.assigned_subjects = document.getElementById('p-subjects')?.value.trim() || null;
    }
    try {
      const updated = await api.patch('/auth/me', payload);
      AuthStore.setUser(updated);
      showToast('Profile updated successfully.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  document.getElementById('password-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/auth/change-password', {
        current_password: document.getElementById('cur-password').value,
        new_password: document.getElementById('new-password').value,
      });
      showToast('Password updated successfully.', 'success');
      e.target.reset();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
});
