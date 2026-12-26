/** Public questions for `/faq`. Site and record answers follow the published snapshot rules. */

export type FaqGroup = 'site' | 'record'

export interface CommonAnswer {
  id: string
  group: FaqGroup
  question: string
  answer: string
  href?: string
  hrefLabel?: string
}

export const FAQ_GROUPS: { id: FaqGroup | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'site', label: 'This site' },
  { id: 'record', label: 'The record' }
]

export const commonFaq: CommonAnswer[] = [
  {
    id: 'what-is-this',
    group: 'site',
    question: 'What is this site?',
    answer: 'OhMyCarrier opens one dated public FMCSA snapshot in the browser: the filing, the fleet, the inspections, the crashes, and the gaps versus the pool. Search reads the published files in this browser.',
    href: '/status',
    hrefLabel: 'Snapshot status'
  },
  {
    id: 'how-to-search',
    group: 'site',
    question: 'How do I look up a company?',
    answer: 'Search takes a USDOT, an MC number, a name, an officer, a phone, an email, a VIN, a plate, or a report number. A bare 5-digit ZIP is read as a USDOT or MC number. It does not match the ZIP column.',
    href: '/',
    hrefLabel: 'Open search'
  },
  {
    id: 'live-fmcsa',
    group: 'site',
    question: 'Is this live FMCSA?',
    answer: 'The page shows the published snapshot on the date printed on it. A QCMobile compare on an opened record uses the visitor’s own web key and lines the same fields up against the live response.',
    href: '/status',
    hrefLabel: 'Snapshot status'
  },
  {
    id: 'search-in-browser',
    group: 'site',
    question: 'Does search send my query to a server?',
    answer: 'The search itself runs in this browser: the database engine reads the published files here and no query text is sent to run it. There is no account. What can leave the browser is the address of the page: opening or reloading a link that carries a search (?q=…, ?dot=…, a shared list) sends that address to the host and CDN as part of the page request. A dataset file request does not include your search term. Settings can store six files in this browser for later searches on the same browser.',
    href: '/privacy',
    hrefLabel: 'Privacy and browser storage'
  },
  {
    id: 'inactive-lookup',
    group: 'site',
    question: 'Can I look up an inactive USDOT?',
    answer: 'Name search reads the active and pending profile. An exact DOT or MC that is absent from that file can be read from the inactive census when the Settings toggle is on. Inspection, crash, and insurance figures are not loaded with that inactive row.',
    href: '/settings',
    hrefLabel: 'Settings'
  },
  {
    id: 'lists',
    group: 'site',
    question: 'Where do my lists live?',
    answer: 'Watchlists and named lists stay in this browser. A shared list link holds at most 100 USDOTs. Lists are not an account on a server.',
    href: '/',
    hrefLabel: 'Open search'
  },
  {
    id: 'blank-field',
    group: 'record',
    question: 'Why is a field blank?',
    answer: 'A blank field stays blank. Missing, 0, N, Y, and X stay distinct. The page does not fill a missing value with a guess.'
  },
  {
    id: 'unrated',
    group: 'record',
    question: 'Why does the safety rating say Unrated?',
    answer: 'A missing safety rating is Unrated. That is the census field as published. It is not a score this site computed.'
  },
  {
    id: 'oos-order',
    group: 'record',
    question: 'What does OUT OF SERVICE mean on a company?',
    answer: 'Out of service is an order on that record with no rescind date on this snapshot. Selection uses the rescind date. The OOS status letter is the USDOT registration status, not the order status. Registration, the order, and authority stay separate.'
  },
  {
    id: 'authority',
    group: 'record',
    question: 'What is authority on the filing?',
    answer: 'Authority is the common, contract, and broker filing. The page shows it separately from registration and from an out-of-service order. A property grant is not a household-goods grant.'
  },
  {
    id: 'fleet-counts',
    group: 'record',
    question: 'Are the truck and driver counts live?',
    answer: 'Fleet and driver values are the MCS-150 filing on this snapshot. Reported miles are the MCS-150 figures stored on the current census row. They are not an odometer.'
  },
  {
    id: 'twenty-four-month',
    group: 'record',
    question: 'What is the 24-month window?',
    answer: 'Inspection, crash, and violation counts on the carrier row come from the 731-day safety file. The opened inspection list is the history file for that USDOT. A missing inspection is a missing roadside row, not a finding that the filing is idle.'
  },
  {
    id: 'shared-contact',
    group: 'record',
    question: 'What does a shared phone, email, or address mean?',
    answer: 'A shared phone, email, or address is a contact match on the census. It does not imply affiliation, common ownership, or fraud.'
  },
  {
    id: 'avg',
    group: 'record',
    question: 'What is AVG on a carrier row?',
    answer: 'AVG is the average of the vehicle row and the driver row on the safety file. It exists only when both rows have at least one inspection. A tie on the board breaks on USDOT.',
    href: '/stats',
    hrefLabel: 'Open stats'
  },
  {
    id: 'stats-page',
    group: 'record',
    question: 'What is on the stats page?',
    answer: 'National counts, charts, highway inspections, tractors, and Top 100 boards from this snapshot. A count on that page names the file it came from and the snapshot date.',
    href: '/stats',
    hrefLabel: 'Open stats'
  }
]
