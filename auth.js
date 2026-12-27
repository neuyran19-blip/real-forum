// Рабочие вход и регистрация
(() => {
  const form = document.querySelector('#login-form, #register-form');
  if (!form) return;
  const register = form.id === 'register-form';
  const button = form.querySelector('button[type=submit]');
  const error = document.createElement('p');
  error.setAttribute('role', 'alert');
  error.style.cssText = 'color:#ff6b6b;padding:0 12px;text-align:center';
  button.closest('dl').before(error);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try {
      const f = form.elements;
      const body = register
        ? { username: f.username.value, email: f.email.value, password: f.password.value,
            confirm: f.confirm.value, accept: f.accept.checked }
        : { login: f.login.value, password: f.password.value, remember: f.remember.checked };
      if (register && body.password !== body.confirm) throw Error('Пароли не совпадают.');
      const session = await (await fetch('/api/session', { credentials: 'same-origin' })).json();
      const response = await fetch(register ? '/api/register' : '/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf },
        body: JSON.stringify(body)
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Не получилось. Попробуйте ещё раз.');
      location.assign('account.html');
    } catch (err) {
      error.textContent = err.message;
      button.disabled = false;
    }
  });
})();
