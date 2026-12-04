import { UserProfile } from '@clerk/clerk-react';

// Clerk's prebuilt account management: profile, email addresses and, when the
// Clerk instance has the password attribute enabled, the password section.
// Which sections appear is decided by the instance settings, not by this page.
const clerkAppearance = {
  variables: {
    colorPrimary: '#C8501A',
    borderRadius: '8px',
    fontFamily: 'inherit',
  },
  elements: {
    rootBox: 'w-full',
    cardBox: 'w-full max-w-full shadow-none border border-border-default rounded-lg',
  },
};

export default function Account() {
  return (
    <div className="max-w-4xl mx-auto py-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-text-primary">Account</h1>
        <p className="text-sm text-text-secondary mt-1">
          Manage your profile, email and password
        </p>
      </div>
      <UserProfile routing="path" path="/account" appearance={clerkAppearance} />
    </div>
  );
}
