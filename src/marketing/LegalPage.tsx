import { SITE } from './config';
import { Footer, Nav } from './Landing';

type Section = { h: string; p: string[] };

const TERMS: Section[] = [
  { h: '1. Agreement', p: [`These Terms govern your use of ${SITE.name}, a hosted AI agent workspace operated by ${SITE.company} ("we", "us"). By subscribing or using the service you agree to them.`] },
  { h: '2. The service', p: [`We provide a dedicated, isolated instance of ${SITE.name} for your account. Access is limited to the email address you registered. You are responsible for keeping your credentials and connected accounts secure.`] },
  { h: '3. Subscription and billing', p: [`The subscription costs $${SITE.price} per ${SITE.priceInterval}, billed in advance through our payment processor. It renews automatically until cancelled. You can cancel at any time; access continues to the end of the paid period. Except where required by law, fees already paid are non-refundable.`, 'Usage of third-party model providers (for example OpenAI, Anthropic or Google) is billed by those providers to you, using the API keys you supply, unless your plan states otherwise.'] },
  { h: '4. Acceptable use', p: ['You may not use the service to break the law, infringe others\u2019 rights, send spam, attack or probe third-party systems, or generate content that is unlawful or harmful. Agents act on your instructions and with the permissions you grant them; you are responsible for what they do on your behalf.'] },
  { h: '5. Your content', p: ['You keep ownership of everything you put into the service, including prompts, memories, files and skills. You grant us only the limited right to store and process it to operate the service for you.'] },
  { h: '6. Third-party services', p: ['The service connects to third parties you choose (LLM providers, Google Drive, Telegram, GitHub, Slack and others). Their terms apply to your use of them, and we are not responsible for their availability or behavior.'] },
  { h: '7. Availability and changes', p: ['We aim for high availability but do not guarantee uninterrupted service. We may update the service and these Terms; material changes will be announced by email or in the product.'] },
  { h: '8. Disclaimer and liability', p: ['The service is provided "as is". AI output can be wrong; review it before relying on it. To the maximum extent permitted by law, our total liability is limited to the fees you paid in the 12 months before the claim, and we are not liable for indirect or consequential damages.'] },
  { h: '9. Termination', p: ['You may cancel at any time. We may suspend or terminate accounts that violate these Terms. After termination your instance and its data are deleted within 30 days.'] },
  { h: '10. Contact', p: [`Questions about these Terms: ${SITE.contactEmail}.`] },
];

const PRIVACY: Section[] = [
  { h: '1. Who we are', p: [`${SITE.company} operates ${SITE.name}. This policy explains what we collect and how we use it. Contact: ${SITE.contactEmail}.`] },
  { h: '2. What we collect', p: ['Account data: your email address and sign-in profile from Google.', 'Workspace data you create: agent configurations, memories, skills, task schedules, conversation history and files.', 'Connector credentials you add to the Vault (API keys, tokens). These are encrypted at rest with a key unique to your instance.', 'Billing data is handled by our payment processor; we do not store full card numbers.', 'Basic operational logs (timestamps, errors, request metadata) for reliability and security.'] },
  { h: '3. How we use it', p: ['To run your instance, authenticate you, execute the agents and scheduled tasks you configure, process payments, prevent abuse, and provide support. We do not sell your data and we do not use your content to train models.'] },
  { h: '4. Who receives your data', p: ['When an agent runs, the relevant prompt and context are sent to the model provider you selected, using your key. Data also flows to connectors you enable. Our infrastructure and payment providers process data on our behalf under their own security commitments.'] },
  { h: '5. Isolation and security', p: ['Each customer runs in an isolated instance gated to the registered email, with per-customer encryption keys for the Connector Vault. No system is perfectly secure, but we use encryption in transit and at rest and restrict internal access.'] },
  { h: '6. Retention and deletion', p: ['We keep your data while your subscription is active. After cancellation, your instance and data are deleted within 30 days. You can request earlier deletion or an export at any time by email.'] },
  { h: '7. Your rights', p: ['Depending on where you live, you may have the right to access, correct, delete or export your data, and to object to certain processing. Email us and we will respond within a reasonable time.'] },
  { h: '8. Cookies', p: ['We use only the storage needed to keep you signed in and remember preferences. No advertising trackers.'] },
  { h: '9. Changes', p: ['We will post updates here and change the effective date.'] },
];

export function LegalPage({ kind }: { kind: 'terms' | 'privacy' }) {
  const sections = kind === 'terms' ? TERMS : PRIVACY;
  const title = kind === 'terms' ? 'Terms of Service' : 'Privacy Policy';
  return (
    <div className="min-h-screen bg-[#05060f] text-slate-300">
      <Nav />
      <main className="mx-auto max-w-3xl px-6 pb-24 pt-36">
        <h1 className="text-4xl font-bold tracking-tight text-white">{title}</h1>
        <p className="mt-2 text-sm text-slate-500">Effective {SITE.effectiveDate}</p>
        <div className="mt-10 space-y-8">
          {sections.map((s) => (
            <section key={s.h}>
              <h2 className="text-lg font-semibold text-white">{s.h}</h2>
              {s.p.map((t) => (
                <p key={t} className="mt-2 leading-relaxed">{t}</p>
              ))}
            </section>
          ))}
        </div>
      </main>
      <Footer />
    </div>
  );
}
