/**
 * ExamFlow Auth Page Logic (Login, Registration, Forgot/Reset Password)
 */
document.addEventListener('DOMContentLoaded', () => {
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = loginForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Signing in...';
      try {
        const res = await api.post('/auth/login', {
          email: document.getElementById('email').value.trim(),
          password: document.getElementById('password').value,
        });
        AuthStore.setToken(res.access_token);
        AuthStore.setUser(res.user);
        showToast(`Welcome back, ${res.user.full_name}!`, 'success');
        setTimeout(() => { window.location.href = roleDashboardUrl(res.user.role); }, 350);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In';
      }
    });
  }

  const regForm = document.getElementById('register-form');
  if (regForm) {
    regForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = regForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Creating account...';
      try {
        const res = await api.post('/auth/register', {
          full_name: document.getElementById('full_name').value.trim(),
          student_id_number: document.getElementById('student_id_number').value.trim(),
          email: document.getElementById('email').value.trim(),
          password: document.getElementById('password').value,
          phone: document.getElementById('phone').value.trim() || null,
          department: document.getElementById('department').value.trim(),
          institution: document.getElementById('institution').value.trim(),
          academic_year: document.getElementById('academic_year').value.trim(),
          section: document.getElementById('section').value.trim(),
        });
        AuthStore.setToken(res.access_token);
        AuthStore.setUser(res.user);
        showToast('Account created! Redirecting to your portal...', 'success');
        setTimeout(() => { window.location.href = '/pages/student-dashboard.html'; }, 400);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Create Student Account';
      }
    });
  }

  // Forgot & Reset Password modal
  const forgotBtn = document.getElementById('forgot-password-link');
  const forgotModal = document.getElementById('forgot-modal');
  if (forgotBtn && forgotModal) {
    forgotBtn.onclick = (e) => { e.preventDefault(); forgotModal.classList.add('open'); };
    forgotModal.querySelector('#close-forgot').onclick = () => forgotModal.classList.remove('open');

    document.getElementById('request-reset-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api.post('/auth/forgot-password', {
          email: document.getElementById('reset-email').value.trim(),
        });
        showToast(res.message, 'success');
        if (res.dev_reset_token) {
          document.getElementById('reset-token').value = res.dev_reset_token;
          showToast('Development reset token auto-filled below.', 'info');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    document.getElementById('confirm-reset-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api.post('/auth/reset-password', {
          token: document.getElementById('reset-token').value.trim(),
          new_password: document.getElementById('reset-new-password').value,
        });
        showToast(res.message, 'success');
        forgotModal.classList.remove('open');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }
});
