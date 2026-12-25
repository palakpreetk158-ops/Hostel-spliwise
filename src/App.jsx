
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import './App.css';

function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isSignup, setIsSignup] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  const handleAuth = async (e) => {
    e.preventDefault();
    setMessage('');
    setSubmitting(true);

    try {
      const { error } = isSignup
        ? await supabase.auth.signUp({ email, password })
        : await supabase.auth.signInWithPassword({ email, password });

      if (error) throw error;

      setMessage(
        isSignup
          ? 'Account created successfully!'
          : 'Logged in successfully!'
      );

      setPassword('');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    const { error } = await supabase.auth.signOut();

    if (error) setMessage(error.message);
    else setMessage('Logged out successfully.');
  };

  if (loading) {
    return <div className="app-container">Loading...</div>;
  }

  if (session) {
    return (
      <div className="app-container">
        <div className="auth-card">
          <h1>Hostel Splitwise</h1>
          <h2>Welcome! 🎉</h2>

          <p>You are logged in as:</p>
          <strong>{session.user.email}</strong>

          <button onClick={handleLogout}>
            Log out
          </button>

          {message && <p>{message}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="app-container">
      <div className="auth-card">
        <h1>Hostel Splitwise</h1>

        <p className="subtitle">
          Split expenses. Share memories. Stay even.
        </p>

        <h2>{isSignup ? 'Create your account' : 'Welcome back!'}</h2>

        <form onSubmit={handleAuth}>
          <label>Email</label>
          <input
            type="email"
            placeholder="Enter your email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label>Password</label>
          <input
            type="password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={6}
            required
          />

          <button type="submit" disabled={submitting}>
            {submitting
              ? 'Please wait...'
              : isSignup
                ? 'Create account'
                : 'Log in'}
          </button>
        </form>

        {message && <p className="message">{message}</p>}

        <p className="switch-mode">
          {isSignup ? 'Already have an account?' : "Don't have an account?"}

          <button
            className="text-button"
            onClick={() => {
              setIsSignup(!isSignup);
              setMessage('');
            }}
          >
            {isSignup ? 'Log in' : 'Sign up'}
          </button>
        </p>
      </div>
    </div>
  );
}

export default App;
