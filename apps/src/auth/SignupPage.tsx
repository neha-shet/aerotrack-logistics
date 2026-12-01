import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Navigation } from 'lucide-react';
import {
  isValidEmail,
  isValidIndianPhone,
  normalizeEmail,
  normalizeIndianPhone,
  validatePasswordRules,
} from '@aerotrack/shared';
import { useAuth } from './AuthContext.tsx';
import { ApiClientError } from '../lib/api.ts';

export function SignupPage() {
  const { signup } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Create account — AeroTrack';
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (fullName.trim().length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (!isValidEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone || !isValidIndianPhone(phone)) {
      setError('Please enter a valid 10-digit Indian mobile number starting with 6-9 (optional +91).');
      return;
    }
    const pwCheck = validatePasswordRules(password);
    if (!pwCheck.valid) {
      setError(pwCheck.error!);
      return;
    }

    setSubmitting(true);
    try {
      await signup({
        fullName: fullName.trim(),
        email: normalizeEmail(email),
        phone: normalizedPhone,
        password,
      });
      navigate('/customer', { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to create your account right now. Please try again.');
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
            <Navigation size={18} strokeWidth={2} />
          </span>
          <span>AeroTrack</span>
        </div>

        <h1 className="auth-title">Create your account</h1>
        <p className="auth-subtitle">Send and track packages across Bengaluru.</p>

        <form className="form-stack" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="alert-error" role="alert">
              <AlertCircle size={18} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{error}</span>
            </div>
          )}

          <div className="field-group">
            <label htmlFor="signup-name" className="field-label">
              Full name
            </label>
            <input
              id="signup-name"
              type="text"
              autoComplete="name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Your full name"
              className="field-input"
            />
          </div>

          <div className="field-group">
            <label htmlFor="signup-email" className="field-label">
              Email address
            </label>
            <input
              id="signup-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.in"
              className="field-input"
            />
          </div>

          <div className="field-group">
            <label htmlFor="signup-phone" className="field-label">
              Phone number
            </label>
            <input
              id="signup-phone"
              type="tel"
              autoComplete="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98450 12345"
              className="field-input"
            />
          </div>

          <div className="field-group">
            <label htmlFor="signup-password" className="field-label">
              Password
            </label>
            <input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="field-input"
            />
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
            {submitting ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <div className="auth-footer">
          Already have an account?{' '}
          <Link to="/login" className="auth-link">
            Sign in
          </Link>
        </div>
      </div>
    </main>
  );
}
