import type { PlatformPlanTier } from '@/lib/billing/platformPlanTier';
import { OWNER_FAQ } from '@/lib/marketing/ownerFaq';

export type MarketingFeatureBullet =
  | string
  | {
      text: string;
      tierLabel: string;
    };

export type MarketingFeatureShowcase = {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  bullets: MarketingFeatureBullet[];
  imageSrc?: string;
  imageAlt: string;
  visual?: 'screenshot' | 'sms';
  tierBadge?: {
    label: string;
    tier: PlatformPlanTier;
  };
};

export function marketingFeatureBulletText(bullet: MarketingFeatureBullet): string {
  return typeof bullet === 'string' ? bullet : bullet.text;
}

export type MarketingPersona = {
  title: string;
  subtitle: string;
  pain: string;
  solution: string;
};

export type MarketingFaqItem = {
  question: string;
  answer: string;
};

export const MARKETING_HERO = {
  eyebrow: 'Built for residential & commercial cleaning',
  title: 'Run your cleaning business from one console',
  lead: 'Schedule crews, send quotes, invoice clients, and close the books — with a branded customer portal your clients actually use.',
  note: '7-day free trial · No credit card required · Cancel anytime',
};

export const MARKETING_PERSONAS: MarketingPersona[] = [
  {
    title: 'Owner',
    subtitle: 'Grow without the chaos',
    pain: 'Stop juggling spreadsheets, group texts, and five different apps.',
    solution: 'One workspace for quotes, scheduling, billing, and team visibility.',
  },
  {
    title: 'Office manager',
    subtitle: 'Run the day smoothly',
    pain: 'A cancelled job or a failed card hold should not leave the cleaner and the office guessing.',
    solution:
      'Cancellations notify the cleaner, the office, and the customer. A failed card hold stays on the schedule as at risk.',
  },
  {
    title: 'Bookkeeper',
    subtitle: 'Close the month with confidence',
    pain: 'Chasing AR, matching Zelle deposits, and prepping payroll exports takes forever.',
    solution: 'Month-end close workflow, bank reconciliation, and payroll-ready reports.',
  },
];

export const MARKETING_FEATURE_SHOWCASES: MarketingFeatureShowcase[] = [
  {
    id: 'schedule',
    eyebrow: 'Scheduling',
    title: 'Route-aware scheduling for your crew',
    description:
      'Day, week, and month views with recurring visits, employee filters, and reschedule requests from customers — all in one calendar.',
    bullets: [
      'Drag-and-drop day views with assignees',
      'Preview the next 60 days before you save a repeating series',
      'Block a second active series that would put the same client in the same time slot',
      'When a visit is cancelled, the cleaner, the office, and the customer are notified',
    ],
    imageSrc: '/marketing/feature-schedule.png',
    imageAlt: 'Clean Scheduler schedule view showing cleaning visits on a day calendar',
  },
  {
    id: 'quotes',
    eyebrow: 'Sales',
    title: 'Quotes that close faster',
    description:
      'Send branded estimates with line items and photos. When a quote is accepted, schedule the first visit in one click.',
    bullets: [
      'Pipeline board from draft to accepted',
      'Prefill visits from accepted quotes',
      'Convert accepted work to invoices',
    ],
    imageSrc: '/marketing/feature-quotes.png',
    imageAlt: 'Clean Scheduler quotes pipeline with estimate cards by status',
  },
  {
    id: 'billing',
    eyebrow: 'Payments',
    title: 'Get paid without the chase',
    description:
      'Invoice customers, accept cards and ACH via Stripe Connect, and track Zelle and check payments through your linked bank account.',
    bullets: [
      'Outstanding balance and collections reports',
      'A failed card hold stays on the schedule and is marked at risk',
      'The office can retry the payment, contact the client, or cancel',
    ],
    imageSrc: '/marketing/feature-billing.png',
    imageAlt: 'Clean Scheduler invoice list with payment status and amounts due',
  },
  {
    id: 'customer-portal',
    eyebrow: 'Customer experience',
    title: 'A branded portal your customers use',
    description:
      'Give every client a clear view of upcoming cleanings, open quotes, and balances due — under your business name.',
    bullets: [
      'Upcoming visits and service history',
      'Pay invoices and manage subscriptions',
      'Request reschedule times online',
    ],
    imageSrc: '/marketing/feature-customers.png',
    imageAlt: 'Clean Scheduler customer directory with residential and commercial accounts',
    tierBadge: { label: 'Business plan', tier: 'business' },
  },
  {
    id: 'campaigns',
    eyebrow: 'Marketing',
    title: 'Email campaigns to fill your calendar',
    description:
      'Send promotional emails to opted-in customers with open and click tracking — perfect for slow seasons and new service launches.',
    bullets: [
      'Audience presets from your customer list',
      'Branded sends with CAN-SPAM footer',
      'Draft, schedule, and performance metrics',
    ],
    imageSrc: '/marketing/feature-customers.png',
    imageAlt: 'Clean Scheduler customer directory used to build campaign audiences',
    tierBadge: { label: 'Business plan', tier: 'business' },
  },
  {
    id: 'reports',
    eyebrow: 'Bookkeeping',
    title: 'Month-end close built for cleaning bookkeepers',
    description:
      'Run collections, payment audits, and a quality and profit view from one reports hub. Owners and admins can see revenue next to quote close rate, complaints, re-cleans, and refunds.',
    bullets: [
      'Quality and profit by client and by cleaner for a date range you choose',
      'Log a complaint or a re-clean against a visit',
      { text: 'Payroll export for ADP, Gusto, and QuickBooks', tierLabel: 'Business+' },
      { text: 'Advanced analytics and forecasting', tierLabel: 'Pro plan' },
    ],
    imageSrc: '/marketing/feature-reports.png',
    imageAlt: 'Clean Scheduler payment audits report for check and cash tracking',
    tierBadge: { label: 'Business+', tier: 'business' },
  },
  {
    id: 'sms',
    eyebrow: 'Communication',
    title: 'SMS reminders and review requests on Pro',
    description:
      'Reach customers on the channel they actually read — visit reminders, quote follow-ups, and review nudges via text message.',
    bullets: [
      '25,000 SMS segments per month included',
      'Visit reminders and on-my-way notifications',
      'Review request campaigns alongside email',
    ],
    imageAlt: 'Sample Pro SMS visit reminder, quote notice, and overdue invoice text',
    visual: 'sms',
    tierBadge: { label: 'Pro plan', tier: 'pro' },
  },
];

export const MARKETING_HOW_IT_WORKS = [
  {
    step: 1,
    title: 'Start your free trial',
    description: 'Create your workspace in minutes. No credit card required.',
  },
  {
    step: 2,
    title: 'Add your first quote or customer',
    description:
      'Your dashboard includes a Getting started checklist — follow it to price jobs and build your customer list.',
  },
  {
    step: 3,
    title: 'Schedule jobs and get paid',
    description: 'Connect Stripe when you are ready to accept cards and ACH.',
  },
];

export const MARKETING_THREE_PORTALS = [
  {
    title: 'Team portal',
    description: 'Your office and field staff manage quotes, schedule, billing, and reports.',
    imageSrc: '/marketing/hero-dashboard.png',
    imageAlt: 'Clean Scheduler team dashboard with today’s jobs and key metrics',
  },
  {
    title: 'Customer portal',
    description: 'Clients view appointments, pay invoices, and request reschedules online.',
    imageSrc: '/marketing/feature-customers.png',
    imageAlt: 'Clean Scheduler customer-facing account management',
  },
  {
    title: 'Mobile-friendly field view',
    description: 'Crews check in, complete visits, and record payments from any phone.',
    imageSrc: '/marketing/feature-schedule-mobile.png',
    imageAlt: 'Clean Scheduler mobile schedule for field workers',
    variant: 'mobile' as const,
  },
];

const MARKETING_FAQ_CORE: MarketingFaqItem[] = [
  {
    question: 'Do you offer cleaning scheduling software?',
    answer:
      'Yes. Clean Scheduler includes cleaning scheduling software with recurring visit rules, crew assignment, customer reschedule requests, and mobile field views. See our scheduling features page for details.',
  },
  {
    question: 'How do cleaning companies accept online payments?',
    answer:
      'Connect Stripe to add secure pay links to invoices. Customers pay by card or ACH from the invoice email or customer portal. You can also record cash, checks, and Zelle — see our online payments feature page.',
  },
  {
    question: 'Should I replace my cleaning spreadsheet?',
    answer:
      'Upgrade when multiple people need the same live schedule or month-end AR takes hours reconciling texts and payment screenshots. See our guide on replacing spreadsheet software for a practical migration path.',
  },
  {
    question: 'Does Clean Scheduler integrate with Stripe?',
    answer:
      'Yes. Stripe Connect lets cleaning companies accept card and ACH payments on invoices. Your Clean Scheduler subscription is billed separately from customer payments. See our Stripe integration page for details.',
  },
  {
    question: 'Do you have commercial cleaning scheduling software?',
    answer:
      'Yes. Clean Scheduler supports multi-site janitorial routes, recurring visit rules per property, crew assignment, and month-end AR reports — built for commercial and residential mixed books.',
  },
  {
    question: 'Do I need a credit card to start the trial?',
    answer:
      'No. Every plan includes a 7-day free trial with no credit card required. You can explore quotes, scheduling, and invoicing before subscribing.',
  },
  {
    question: 'Can I switch plans later?',
    answer:
      'Yes. Upgrade or change plans anytime through Stripe billing. Feature gates in the app match the plan comparison on our pricing page.',
  },
  {
    question: 'What is the difference between platform billing and customer payments?',
    answer:
      'Your Clean Scheduler subscription (Starter, Business, or Pro) is separate from payments you collect from your cleaning clients. Customer invoicing uses your own Stripe Connect account.',
  },
  {
    question: 'How does Zelle tracking work?',
    answer:
      'Clean Scheduler does not connect directly to Zelle. When you link your business bank account, we help match Zelle and ACH deposits to open invoices during reconciliation.',
  },
  {
    question: 'Do you integrate with QuickBooks or payroll systems?',
    answer:
      'Business and Pro plans include payroll export reports with CSV layouts for generic use, ADP, Gusto, and QuickBooks. We do not sync live with accounting software today.',
  },
  {
    question: 'What happens when my trial ends?',
    answer:
      'If you subscribe, your workspace stays active. If not, access pauses until you subscribe. Canceled workspaces are deleted after 30 days. Owners can manage billing or delete the workspace from account settings.',
  },
  ...OWNER_FAQ,
  {
    question: 'Is Clean Scheduler only for cleaning businesses?',
    answer:
      'Yes. We built the product specifically for residential and commercial cleaning companies — not generic field service.',
  },
  {
    question: 'How is my data protected?',
    answer:
      'We use HTTPS, access controls, and Postgres row-level security. See our Security & Trust page and Privacy Policy for full details.',
  },
];

/** Full marketing FAQ. Homepage shows a short subset; `/help/faq` keeps every question. */
export const MARKETING_FAQ: MarketingFaqItem[] = MARKETING_FAQ_CORE;

const HOME_FAQ_QUESTIONS = [
  'Do I need a credit card to start the trial?',
  'How much does Clean Scheduler cost?',
  'Can I switch plans later?',
  'Are features sold as add-ons?',
  'What happens when my trial ends?',
  'Do you offer cleaning scheduling software?',
  'How do cleaning companies accept online payments?',
  'What can customers do in the portal?',
] as const;

/** Short homepage FAQ. Remaining questions stay on `/help/faq`. */
export const MARKETING_HOME_FAQ: MarketingFaqItem[] = HOME_FAQ_QUESTIONS.map((question) => {
  const item = MARKETING_FAQ.find((entry) => entry.question === question);
  if (!item) {
    throw new Error(`Missing homepage FAQ question: ${question}`);
  }
  return item;
});

/** Extended FAQ for /help/faq — includes homepage questions plus help-center-specific answers. */
export const HELP_CENTER_FAQ: MarketingFaqItem[] = [
  ...MARKETING_FAQ,
  {
    question: 'Where can I find guides for cleaning business owners?',
    answer:
      'Visit our Guides for cleaning businesses for walkthroughs on pricing jobs, recurring schedules, scheduling crews, dispatch vs scheduling, getting paid, month-end close, and winning commercial accounts.',
  },
  {
    question: 'How does Clean Scheduler compare to other cleaning software?',
    answer:
      'See our comparison hub for honest reviews against Jobber, ZenMaid, Launch27, Housecall Pro, and Swept — including when a competitor may still be the better fit.',
  },
];

export const MARKETING_SOCIAL_PROOF = {
  headline: 'Built for cleaning teams who need one system — not five',
  highlights: [
    'Quotes → schedule → invoice workflow',
    'Residential & commercial',
    'Month-end close reports',
    'Customer portal on Business+',
  ],
  trustItems: [
    {
      label: 'Free to evaluate',
      detail: '7-day trial with no credit card required.',
      href: '/start-trial',
    },
    {
      label: 'Payments via Stripe',
      detail: 'Accept cards and ACH through Stripe Connect.',
      href: '/features/invoicing-and-payments',
    },
    {
      label: 'Security posture',
      detail: 'Published access-control and information-security policies.',
      href: '/security',
    },
    {
      label: 'Help when you need it',
      detail: 'Guides for owners, office staff, and customers.',
      href: '/help',
    },
  ],
};
