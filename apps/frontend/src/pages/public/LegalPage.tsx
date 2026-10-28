import { Link } from 'react-router-dom';
import { Wordmark } from '../../components/brand/Logo';
import { AUTHOR } from '../../lib/contact';

type Doc = 'terms' | 'privacy' | 'refunds';

const UPDATED = '28 October 2026';

/*
 * DRAFT legal text for launch preparation. It is a starting point written by
 * an engineer, NOT legal advice: have it reviewed by a qualified lawyer for
 * your jurisdiction (and your payment providers' requirements) before launch.
 */
const DOCS: Record<Doc, { title: string; sections: Array<[string, string]> }> = {
  terms: {
    title: 'Terms of Service',
    sections: [
      ['Service', 'IncidentFlow provides hosted incident-management software ("the Service") to organizations that create an account ("Customers").'],
      ['Accounts', 'You are responsible for your account credentials and for activity under your organization. Owners and admins control who has access.'],
      ['Free trial and subscription', 'New organizations receive a free trial. Continued use of paid features requires a subscription billed monthly in advance with automatic renewal (autopay) through Razorpay or Stripe until cancelled.'],
      ['Cancellation', 'You can cancel autopay at any time from the Billing page. Access continues until the end of the paid period; no further charges are made.'],
      ['Acceptable use', 'Do not misuse the Service, attempt to access other customers’ data, or use it for unlawful purposes. We may suspend accounts that violate these terms.'],
      ['Your data', 'You own the data you put into IncidentFlow. If your subscription lapses, you keep read access to existing data; creating new incidents and running AI investigations requires an active subscription.'],
      ['AI features', 'AI investigations produce suggestions and hypotheses that may be wrong. They are not a substitute for human judgement, and recommended actions are never executed automatically.'],
      ['Availability and liability', 'The Service is provided on an "as is" basis. To the extent permitted by law, liability is limited to the fees paid in the twelve months before the claim.'],
      ['Changes', 'We may update these terms; material changes will be notified to organization owners in advance.'],
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    sections: [
      ['What we collect', 'Account data (name, work email, organization), the incident data you enter or upload, and operational logs needed to run and secure the Service.'],
      ['Payments', 'Payments are processed by Razorpay and Stripe. IncidentFlow never receives or stores card numbers, UPI PINs, or bank credentials; we store only subscription status, amounts, and provider references.'],
      ['How we use it', 'To provide the Service, secure it, send transactional emails (invitations, password resets), and comply with law. We do not sell personal data.'],
      ['AI processing', 'If AI investigation is enabled, relevant incident data and documents you index are sent to the configured AI provider to produce an analysis. Secrets are redacted before processing.'],
      ['Isolation and security', 'Each organization’s data is isolated; passwords are hashed with Argon2; traffic must be served over HTTPS in production.'],
      ['Retention', 'Data is kept while your organization is active. Owners can request export or deletion by contacting us.'],
      ['Contact', `Privacy questions: ${AUTHOR.email}`],
    ],
  },
  refunds: {
    title: 'Cancellation & Refund Policy',
    sections: [
      ['Free trial', 'You are not charged during the free trial.'],
      ['Autopay', 'Subscriptions renew automatically each month on the same date until cancelled. You will receive a receipt from the payment provider for each charge.'],
      ['Cancelling', 'Cancel anytime from Billing → Cancel autopay. Access continues until the end of the paid period.'],
      ['Refunds', 'Charges are generally non-refundable for partial months. If you were charged in error or after cancelling, contact us within 7 days and we will refund the charge to the original payment method.'],
      ['Failed payments', 'If an automatic payment fails, the provider retries it. Paid features stay available during a grace period; after it ends, new incidents and AI investigations pause until payment succeeds. Your data stays readable.'],
      ['Contact', `Billing questions: ${AUTHOR.email}`],
    ],
  },
};

export default function LegalPage({ doc }: { doc: Doc }) {
  const { title, sections } = DOCS[doc];
  return (
    <div className="landing">
      <header className="landing-nav">
        <Link to="/" className="brand" aria-label="IncidentFlow home">
          <Wordmark />
        </Link>
        <nav className="landing-nav-links" aria-label="Legal">
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/refunds">Refunds</Link>
        </nav>
      </header>
      <main className="landing-section legal">
        <h1 className="landing-h2" style={{ textAlign: 'left' }}>
          {title}
        </h1>
        <p className="metric-hint">
          Last updated {UPDATED}. Draft pending legal review. Operated by {AUTHOR.name} ({AUTHOR.email}).
        </p>
        {sections.map(([heading, body]) => (
          <section key={heading}>
            <h2>{heading}</h2>
            <p>{body}</p>
          </section>
        ))}
      </main>
    </div>
  );
}
