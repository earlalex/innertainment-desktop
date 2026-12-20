/**
 * src/core/catalog.mjs — Authentic Innertainment Media Entertainment Catalog & Billing Plans
 * Strictly focused on Streaming, Originals Vault, Videos & Shorts, Podcasts, Audio & Billing.
 */

export const SITE_ORIGIN = 'https://innertainment.media';

export function parseDurationToSeconds(dur) {
  if (typeof dur === 'number' && Number.isFinite(dur)) return Math.max(0, Math.round(dur));
  const raw = String(dur || '').trim();
  if (!raw || /^short$/i.test(raw)) return 60;
  const parts = raw.split(':').map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function formatWatchTimeHuman(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export const BILLING_PLANS = [
  {
    id: 'innertainment-streaming-all-access',
    name: 'Innertainment Streaming — All-Access Pass',
    priceLabel: '$4.95 / mo',
    priceCents: 495,
    interval: 'month',
    badge: 'MOST POPULAR',
    accent: '#2CE6E6',
    planTier: 'all_access',
    description:
      'Unlimited desktop & web streaming to all Innertainment Originals (D.F.E.C.T.), Director’s Cuts, Ascension Avenue full video & audio podcasts, Kav Ticket visuals, and live member specials.',
    features: [
      'Full access to D.F.E.C.T. & Innertainment Originals Vault',
      'Ad-free Ascension Avenue Podcast video & audio episodes',
      'Kav Ticket studio visual sessions & Solfeggio streams',
      'Synced Continue Watching, Watchlist & Watched History',
    ],
    stripePaymentLink: 'https://buy.stripe.com/bJeaEYdjVeEg79Z2dB38401',
    accountUrl: `${SITE_ORIGIN}/account`,
  },
  {
    id: 'individual-watch-token-72h',
    name: 'Individual 72-Hour Watch Token',
    priceLabel: '$1.95 one-time',
    priceCents: 195,
    interval: 'once',
    badge: 'NO SUBSCRIPTION',
    accent: '#F2B84B',
    planTier: 'token_72h',
    description:
      'Single-title on-demand Watch Token granting 72-hour streaming access bound securely to your IP address. Ideal for watching any individual Originals feature or special.',
    features: [
      'Unlock any single Originals or PPV title for 72 hours',
      'IP-bound instant activation — zero recurring charge',
      'Resume playback across sessions during your 72h window',
    ],
    stripePaymentLink: 'https://buy.stripe.com/28EbJ2bbNao0amb5pN38402',
    accountUrl: `${SITE_ORIGIN}/account`,
  },
  {
    id: 'ascended-master-membership',
    name: 'Ascended Master (Academy + All-Access Streaming)',
    priceLabel: '$27.95 / mo',
    priceCents: 2795,
    interval: 'month',
    badge: 'ALL-INCLUSIVE',
    accent: '#C5A86F',
    planTier: 'ascended_master',
    description:
      'Complete Ascension Avenue Academy self-paced learning courses, verifiable certificates, member-only workshops, PLUS full All-Access Innertainment Streaming.',
    features: [
      'Includes everything in the $4.95/mo All-Access Streaming Pass',
      'All Ascension Avenue Academy self-paced courses & KPI tracks',
      'Member-only live workshops & verifiable certificates',
    ],
    stripePaymentLink: 'https://buy.stripe.com/5kQ5kE7ZB3ZC79ZcSf38403',
    accountUrl: `${SITE_ORIGIN}/account`,
  },
  {
    id: 'kav-ticket-automaton-master',
    name: 'Kav Ticket — Automaton (Direct Studio Master)',
    priceLabel: '$1.99 one-time',
    priceCents: 199,
    interval: 'once',
    badge: 'MUSIC MASTER',
    accent: '#A78BFA',
    planTier: 'music_master',
    description:
      'Own the original mastered single by Kav Ticket (02:06) in lossless WAV + 320 kbps MP3 directly from Innertainment Media.',
    features: [
      'Lossless 24-bit WAV + 320 kbps MP3 studio master',
      'Direct-to-artist release supporting independent music',
    ],
    stripePaymentLink: 'https://buy.stripe.com/3cI14obbN7bOambaK738404',
    accountUrl: `${SITE_ORIGIN}/shop`,
  },
];

function yt(item) {
  return {
    id: `yt-${item.youtubeId}`,
    mediaType: item.mediaType || 'video',
    section: item.section || 'videos',
    title: item.title,
    subtitle: item.subtitle || item.author || 'Innertainment Media',
    description: item.description,
    category: item.category,
    youtubeId: item.youtubeId,
    youtubeUrl: `https://www.youtube.com/watch?v=${item.youtubeId}`,
    thumbnail: item.thumbnail || `https://i.ytimg.com/vi/${item.youtubeId}/hqdefault.jpg`,
    duration: item.duration,
    durationSeconds: parseDurationToSeconds(item.duration),
    access: item.access || 'free',
    heroFeatured: Boolean(item.heroFeatured),
    badge: item.badge || (item.access === 'subscription' ? 'ORIGINALS VAULT' : item.access === 'ppv' ? 'PPV SPECIAL' : 'FREE STREAM'),
    year: item.year || '2026',
    tags: item.tags || [item.category],
  };
}

export function buildEntertainmentCatalog() {
  const originals = [
    {
      id: 'im-dfect-prologue',
      mediaType: 'video',
      section: 'originals',
      title: 'D.F.E.C.T. | PROLOGUE: Thimphu Valley',
      subtitle: 'Official Animated Spirit-Fi Short · 16:9 Cinema',
      description:
        'What lies 1,400 meters beneath sacred ground? Before the shadow war, before the covert team, and before the code name Adrenalin — watch the official animated Spirit-Fi prologue set in Thimphu Valley, Bhutan.',
      category: 'D.F.E.C.T. Originals',
      youtubeId: 'mZCI7950bYQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=mZCI7950bYQ',
      thumbnail: '../../assets/images/dfect-hero-chamber.jpg',
      duration: '06:22',
      durationSeconds: parseDurationToSeconds('06:22'),
      access: 'free',
      heroFeatured: true,
      badge: 'FREE PREMIERE',
      year: '2026',
      tags: ['D.F.E.C.T.', 'Spirit-Fi', 'Premiere', '4K Master'],
    },
    {
      id: 'im-dfect-s1e1',
      mediaType: 'video',
      section: 'originals',
      title: 'D.F.E.C.T. · S1E1: The Architect’s Ledger',
      subtitle: 'Innertainment Originals Vault · Season 1',
      description:
        'Flagship 16:9 Spirit-Fi thriller series from Innertainment Media. Watch the official Thimphu Valley Prologue preview free, stream full episodes with the $4.95/mo All-Access Pass, or unlock via a $1.95 72-Hour Watch Token.',
      category: 'D.F.E.C.T. Originals',
      youtubeId: 'mZCI7950bYQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=mZCI7950bYQ',
      thumbnail: '../../assets/images/dfect-hero-storm.jpg',
      duration: '42:00',
      durationSeconds: parseDurationToSeconds('42:00'),
      access: 'subscription',
      rentalPrice: 1.95,
      heroFeatured: true,
      badge: 'ALL-ACCESS · $4.95/MO',
      year: '2026',
      tags: ['D.F.E.C.T.', 'Originals Vault', 'Thriller'],
    },
    {
      id: 'im-dfect-directors-cut',
      mediaType: 'video',
      section: 'originals',
      title: 'D.F.E.C.T. · Inside The Defected Lens: Director’s Vault Cut',
      subtitle: 'Executive Producer Breakdown & Solfeggio Sound Design',
      description:
        'Subscriber-exclusive deep dive into D.F.E.C.T. worldbuilding, sacred Solfeggio frequency scoring, and Season 1 visual architecture.',
      category: 'D.F.E.C.T. Originals',
      youtubeId: 'mZCI7950bYQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=mZCI7950bYQ',
      thumbnail: '../../assets/images/dfect-hero-chamber.jpg',
      duration: '28:15',
      durationSeconds: parseDurationToSeconds('28:15'),
      access: 'subscription',
      rentalPrice: 1.95,
      badge: 'VAULT EXCLUSIVE',
      year: '2026',
      tags: ['Behind the Scenes', 'Solfeggio', 'Originals Vault'],
    },
    {
      id: 'im-kav-breaking-curses-visual',
      mediaType: 'video',
      section: 'originals',
      title: 'Kav Ticket · Breaking Curses Studio Visual Session',
      subtitle: 'Music Special · Vault Exclusive',
      description:
        'Unfiltered late-night studio visual session and mix breakdown of "Automaton" by Kav Ticket. Included with All-Access Pass or 72-Hour Watch Token.',
      category: 'Music Specials',
      youtubeId: 'mZCI7950bYQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=mZCI7950bYQ',
      thumbnail: '../../assets/images/kav-ticket-portrait.jpg',
      duration: '18:40',
      durationSeconds: parseDurationToSeconds('18:40'),
      access: 'subscription',
      rentalPrice: 1.95,
      badge: 'MUSIC VAULT',
      year: '2026',
      tags: ['Kav Ticket', 'Music', 'Studio Session'],
    },
    {
      id: 'im-dibia-oracle-special',
      mediaType: 'video',
      section: 'originals',
      title: 'The Dibịa Tarot & Sacred Syncretism: Collector’s Deep Dive',
      subtitle: 'D.F.E.C.T. Universe Special · Pay-Per-View',
      description:
        'Explore the 78 bilingual Igbo & English antique-gold-on-obsidian cards from Dr. Elampa "Dibịa" Tomèn’s sanctuary. Unlock via 72-Hour Watch Token ($1.95) or All-Access Pass.',
      category: 'Specials',
      youtubeId: 'mZCI7950bYQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=mZCI7950bYQ',
      thumbnail: '../../assets/images/dibia-tarot-spread-banner.jpg',
      duration: '34:20',
      durationSeconds: parseDurationToSeconds('34:20'),
      access: 'ppv',
      rentalPrice: 1.95,
      badge: '72-HR TOKEN · $1.95',
      year: '2026',
      tags: ['Dibịa Tarot', 'D.F.E.C.T.', 'Special'],
    },
  ];

  const podcasts = [
    {
      id: 'im-podcast-ascension-s1e1',
      mediaType: 'podcast',
      section: 'podcasts',
      title: 'Ascension Avenue Podcast S1|E1 w/ Ken Matta (Power, Voting Rights & Overcoming)',
      subtitle: 'Host Earl "EarlAlex" Alexander · Full Video & Audio Episode',
      description:
        'Inaugural episode of The Ascension Avenue Podcast. Host Earl "EarlAlex" Alexander sits down with Ken Matta, former Information Security Officer & Election Security Lead for the Arizona Secretary of State’s Office.',
      category: 'Ascension Avenue',
      youtubeId: 'qPeqW1aECOs',
      youtubeUrl: 'https://www.youtube.com/watch?v=qPeqW1aECOs',
      thumbnail: '../../assets/images/ascension-avenue-hero.jpg',
      duration: '1:04:41',
      durationSeconds: parseDurationToSeconds('1:04:41'),
      access: 'free',
      heroFeatured: true,
      badge: 'S1 | E1 · FULL PODCAST',
      year: '2026',
      tags: ['Podcast', 'Ken Matta', 'Power', 'Overcoming'],
    },
    {
      id: 'im-podcast-songlab-spotlight',
      mediaType: 'podcast',
      section: 'podcasts',
      title: 'SongLab Live × Innertainment Media — Independent Artist Ownership',
      subtitle: 'Partner Music Network Conversation',
      description:
        'How independent musicians Plan, Execute, and Grow catalogs while keeping 100% ownership of their masters and audience.',
      category: 'Music & Ownership',
      youtubeId: 'gQJJMU_vX9U',
      youtubeUrl: 'https://www.youtube.com/watch?v=gQJJMU_vX9U',
      thumbnail: '../../assets/images/songlab-live-hosts.jpg',
      duration: '01:00',
      durationSeconds: 60,
      access: 'free',
      badge: 'SPOTLIGHT',
      year: '2026',
      tags: ['SongLab Live', 'Ownership', 'Artists'],
    },
  ];

  const audioTracks = [
    {
      id: 'im-audio-kav-automaton',
      mediaType: 'audio',
      section: 'audio',
      title: 'Automaton (Breaking Curses EP Intro)',
      subtitle: 'Kav Ticket · Breaking Curses EP',
      description:
        'Official studio master by Kav Ticket (02:06). Stream directly inside the desktop audio dock with automatic listen-progress tracking, or purchase the lossless WAV + 320 kbps MP3 master ($1.99).',
      category: 'Kav Ticket',
      audioUrl: '../../assets/audio/kav-ticket-automaton.mp3',
      remoteAudioUrl: `${SITE_ORIGIN}/assets/audio/kav-ticket-automaton.mp3`,
      thumbnail: '../../assets/images/kav-ticket-portrait.jpg',
      duration: '02:06',
      durationSeconds: 126,
      access: 'free',
      heroFeatured: true,
      badge: 'STUDIO MASTER',
      year: '2026',
      tags: ['Kav Ticket', 'Hip-Hop', 'Breaking Curses EP'],
    },
  ];

  const liveStreams = [
    {
      id: 'im-live-dfect-screening',
      mediaType: 'live',
      section: 'live',
      title: 'D.F.E.C.T. | PROLOGUE: Thimphu Valley — Live Community Screening & Q&A',
      subtitle: 'Earl "EarlAlex" Alexander · Innertainment Live Arena',
      description:
        'Watch the official animated Spirit-Fi prologue together live and dive into Season 1 theories with Executive Producer EarlAlex.',
      category: 'Live Screening',
      youtubeId: 'mZCI7950bYQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=mZCI7950bYQ',
      thumbnail: '../../assets/images/dfect-hero-chamber.jpg',
      duration: '06:22',
      durationSeconds: 382,
      access: 'free',
      liveStatus: 'LIVE NOW',
      badge: '● LIVE FREE',
      year: '2026',
      tags: ['Live', 'D.F.E.C.T.', 'Q&A'],
    },
    {
      id: 'im-live-ascension-workshop',
      mediaType: 'live',
      section: 'live',
      title: 'Ascension Avenue Academy — Live Interactive Workshop w/ EarlAlex',
      subtitle: 'Paid Seat Cohort Session · 72h Replay Included',
      description:
        'Interactive workshop walking through The Foundation Workbook (Purpose, Mission, 9 Core Values & 12 KPIs) with live Q&A.',
      category: 'Live Workshop',
      youtubeId: 'qPeqW1aECOs',
      youtubeUrl: 'https://www.youtube.com/watch?v=qPeqW1aECOs',
      thumbnail: '../../assets/images/podcast-studio-panel.jpg',
      duration: '1:04:41',
      durationSeconds: 3881,
      access: 'subscription',
      liveStatus: 'UPCOMING',
      badge: 'PAID SEATS · ACADEMY',
      year: '2026',
      tags: ['Live', 'Academy', 'Workshop'],
    },
  ];

  const freeVideos = [
    yt({
      youtubeId: '7mpxooV70Rg',
      title: 'Shelia Washington’s All Sports Reunion 2026 Sponsored by Prodigi w/ Freqnzy Houze & @EarlAlex',
      subtitle: 'Innertainment Media · Las Vegas Red Carpet',
      description:
        'Red carpet and fairway coverage from Sheila Washington’s 2nd Annual All Sports Reunion: Legends & Executives Golf Invitational at Bali Hai Golf Club on the Las Vegas Strip.',
      category: 'Events & Specials',
      thumbnail: 'https://i.ytimg.com/vi/7mpxooV70Rg/sddefault.jpg',
      duration: '19:20',
      badge: 'FULL SPECIAL',
    }),
  ];

  const shorts = [
    { youtubeId: 'j3Wj4Ms_An0', title: 'Ascension Avenue S1E1: Out now! 🎬', description: 'Premiere highlight announcing Ascension Avenue Podcast Season 1, Episode 1.' },
    { youtubeId: 'gQJJMU_vX9U', title: '@EarlAlex explains Ascension Avenue 🎙️', description: 'EarlAlex breaks down the mission and vision behind Ascension Avenue.' },
    { youtubeId: '6G5qyanTf9U', title: 'BTS Ascension Avenue S1E1 💯🙏🏾', description: 'Behind-the-scenes look from the studio set of Ascension Avenue S1E1.' },
    { youtubeId: '8z-nJuxeHNE', title: 'Knuckle Sandwiches Mesa Arizona 🥪 w/ @EarlAlex', description: 'On-location local spotlight in Mesa, Arizona with @EarlAlex.' },
    { youtubeId: 'BwR6Sgs-kWU', title: 'Comedian T-Rel says you should be here! 💯', description: 'Comedian T-Rel checks in with Innertainment Media.' },
    { youtubeId: 'kiCffrRTpHw', title: 'All Sports Reunion: Jose Canseco ⛳️', description: 'On the course with MLB legend Jose Canseco at Bali Hai Golf Club.' },
    { youtubeId: 'MP1fsoeEFGU', title: 'All Sports Reunion: Alex Thomas 🤣', description: 'Comedian Alex Thomas brings laughs on the red carpet in Las Vegas.' },
    { youtubeId: 'OzoiUgT2MuU', title: 'All Sports Reunion: Prodigi Spotlight 📲', description: 'Event spotlight featuring sponsor Prodigi at the 2026 All Sports Reunion.' },
    { youtubeId: '6KR15LZAZzY', title: 'Prodigi / Freqnzy Houze Red Carpet 🎙️', description: 'Prodigi & Freqnzy Houze red carpet highlight from Las Vegas.' },
    { youtubeId: 'NFzydScNBHE', title: '2026 All Sport Reunion: Shelia Washington 🏌🏾‍♂️', description: 'Highlights with host Shelia Washington at the 2026 All Sports Reunion.' },
    { youtubeId: 'e6XEwfWDLV4', title: 'Las Vegas Honors Shelia Washington 🏆', description: 'Las Vegas honors Shelia Washington for community impact and leadership.' },
    { youtubeId: '9_DWJZVD5Og', title: 'Eric Davis Moonwalked The Bases 🚶🏾‍♂️', description: 'Classic baseball stories with Eric Davis at the All Sports Reunion.' },
    { youtubeId: 'v8JG81kTF4o', title: 'Ascension Avenue S1E1: The Voting Rights Act Change 📝', description: 'Ken Matta & EarlAlex examine pivotal changes to the Voting Rights Act.' },
    { youtubeId: 'g10M9DcczK0', title: 'Ascension Avenue S1E1: MDM Spreads Like Wild Fire 🔥', description: 'How misinformation, disinformation, and malinformation spread.' },
    { youtubeId: '-t2Enf2JcbU', title: 'Ascension Avenue S1E1: Projections Are Not Results 🙅‍♂️', description: 'Why media projections are not certified election results.' },
    { youtubeId: 'yKqBgCk3Prc', title: 'Ascension Avenue S1E1: Fighting The Disease of The Mind 🧠', description: 'Ken Matta and EarlAlex discuss resilience and mental clarity.' },
    { youtubeId: 'GtKNQmutjB8', title: 'Ascension Avenue S1E1: Conspiracy Theories Stir Trepidations ‼️', description: 'How fear-driven narratives erode civic trust.' },
    { youtubeId: '_YN4K8hW0fo', title: 'Ascension Avenue S1E1: MDM Spreads Like a Virus 🦠', description: 'Understanding viral information threats from Ascension Avenue S1E1.' },
    { youtubeId: 'trFu869J8ZQ', title: 'Ascension Avenue S1E1: Is Mail-In Voting Safe? 📨', description: 'Former AZ Election Security Lead Ken Matta breaks down mail-in ballot security.' },
    { youtubeId: '23GoD2MfaA8', title: 'Ascension Avenue S1E1: Election Integrity 🗳️', description: 'Inside Arizona election integrity safeguards.' },
    { youtubeId: '6wsczLZ3OIg', title: 'Ascension Avenue S1E1: Deep Fakes & Election Misinformation 🤖', description: 'Preparing citizens for AI deepfakes and synthetic media.' },
  ].map((s) =>
    yt({
      ...s,
      section: 'shorts',
      category: 'Shorts',
      duration: '01:00',
      badge: 'SHORT',
      author: '@Innertainment-Media Shorts',
    })
  );

  return [...originals, ...podcasts, ...audioTracks, ...liveStreams, ...freeVideos, ...shorts];
}
