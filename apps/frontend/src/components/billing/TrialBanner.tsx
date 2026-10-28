import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { billingApi } from '../../lib/api';
import { isOpsRole, useAuth } from '../../lib/auth';
import type { Entitlement } from '../../types';

/** Trial countdown / payment-problem banner shown across the app. */
export default function TrialBanner() {
  const { user } = useAuth();
  const [ent, setEnt] = useState<Entitlement | null>(null);

  useEffect(() => {
    let alive = true;
    billingApi
      .entitlement()
      .then((e) => alive && setEnt(e))
      .catch(() => undefined); // billing disabled/unreachable: show nothing
    return () => {
      alive = false;
    };
  }, []);

  if (!ent || ent.reason === 'subscribed' || ent.reason === 'cancelled_until_period_end') return null;
  const canManage = isOpsRole(user?.role);
  const link = canManage ? (
    <Link to="/admin/billing" className="banner-link">
      {ent.active ? 'Subscribe' : 'Restore access'}
    </Link>
  ) : (
    <span> Ask your organization owner to subscribe.</span>
  );

  let message: string;
  if (ent.reason === 'trial') {
    if ((ent.trialDaysLeft ?? 99) > 7) return null; // stay quiet early in the trial
    message = `Your free trial ends in ${ent.trialDaysLeft} day${ent.trialDaysLeft === 1 ? '' : 's'}.`;
  } else if (ent.reason === 'grace') {
    message = 'Your last automatic payment failed. The provider is retrying — update your payment method to avoid interruption.';
  } else {
    message =
      ent.reason === 'trial_ended'
        ? 'Your free trial has ended. Existing data is read-only until you subscribe.'
        : 'Your subscription is inactive. Existing data is read-only until payment succeeds.';
  }
  return (
    <div className={`app-banner ${ent.active ? 'tone-warn' : 'tone-bad'}`} role="status">
      {message} {link}
    </div>
  );
}
