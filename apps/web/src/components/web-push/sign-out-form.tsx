'use client';

import { signOut } from '@/lib/auth/actions';
import { webPushDevice } from '@/lib/web-push/browser';

/** "Cerrar sesión": first turns off this browser's notifications (M4), while the session lives. */
async function endSession() {
  await webPushDevice()?.release();
  await signOut();
}

export function SignOutForm({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <form action={endSession} className={className}>
      {children}
    </form>
  );
}
