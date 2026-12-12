import { useState } from 'react';
import { api, type WebUser } from '../api';

export function LoginPage({ onLogin }: { onLogin: (token: string, user: WebUser) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      const result = await api<{ token: string; user: WebUser }>('masuk', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      onLogin(result.token, result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form
        className="card login-card"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1>Tekad Mandiri</h1>
        <p className="muted">Masuk untuk melihat penjualan toko.</p>
        <label className="field">
          Email
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-green" disabled={busy}>
          {busy ? 'Masuk...' : 'Masuk'}
        </button>
      </form>
    </div>
  );
}
