import { Navigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import LoadingSpinner from './LoadingSpinner';

// Role-based route guard. Without the account (auth/me failed) the role is unknown,
// so offer a retry instead of a spinner that never ends.
export default function RoleRoute({ roles, children }) {
  const { user, authError, retryAuth } = useAuth();
  if (!user && authError) {
    return (
      <div role="alert" className="mt-6 bg-surface-card border border-dashed border-border-dashed rounded-lg px-6 py-8 text-center">
        <p className="text-sm text-text-secondary">
          We could not load your account. Check your connection and try again.
        </p>
        <button
          type="button"
          onClick={retryAuth}
          className="mt-4 bg-brand-primary text-white font-semibold text-sm rounded-full px-7 py-3.5 hover:bg-brand-primary-hover active:scale-[0.98] transition"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!user) return <LoadingSpinner />;
  if (!roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return children;
}
