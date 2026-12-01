import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, KeyRound } from 'lucide-react';
import { validatePasswordRules } from '@aerotrack/shared';
import { useAuth } from './AuthContext.tsx';
import { getRoleHomePath } from './RouteGuards.tsx';
import { ApiClientError } from '../lib/api.ts';

export function ChangePasswordPage() {
  const { user, changePassword, logout } = useAuth();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Set your password — AeroTrack';
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    const pwCheck = validatePasswordRules(newPassword, 'New password');
    if (!pwCheck.valid) {
      setError(pwCheck.error!);
      return;
    }
    if (currentPassword === newPassword) {
      setError('New password must be different from your current or temporary password.');
      return;
    }
    setSubmitting(true);
    try {
      const updated = await changePassword(currentPassword, newPassword);
      navigate(getRoleHomePath(updated.role), { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to update your password right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="brand-mark">
          <span className="brand-mark-icon" aria-hidden="true">
            <KeyRound size={18} strokeWidth={2} />
          </span>
          <span>AeroTrack</span>
        </div>

        <h1 className="auth-title">Set a new password</h1>
        <p className="auth-subtitle">
          {user?.mustChangePassword
            ? 'Your account was created with a temporary password. Choose a personal password to continue.'
            : 'Update your account password below.'}
        </p>

        <form className="form-stack" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="alert-error" role="alert">
              <AlertCircle size={18} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{error}</span>
            </div>
          )}

          <div className="field-group">
            <label htmlFor="cp-current" className="field-label">
              Current password
            </label>
            <input
              id="cp-current"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="field-input"
            />
          </div>

          <div className="field-group">
            <label htmlFor="cp-new" className="field-label">
              New password
            </label>
            <input
              id="cp-new"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="field-input"
            />
          </div>

          <div className="field-group">
            <label htmlFor="cp-confirm" className="field-label">
              Confirm new password
            </label>
            <input
              id="cp-confirm"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="field-input"
            />
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
            {submitting ? 'Updating password…' : 'Save new password'}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-full"
            onClick={() => void logout()}
          >
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
