/** When this happens, do this. Same checks as the practice page, asked the way a desk actually asks. */

export interface CommonAnswer {
  question: string
  answer: string
}

export const commonFaq: CommonAnswer[] = [
  {
    question: 'A message offers a truck or a load. The MC number is real. What do I do?',
    answer: 'Look up that USDOT and compare the address that just wrote with the email on the filing. Then call the phone on the filing, the number you looked up. If that desk does not know the load, stop.'
  },
  {
    question: 'The email is Gmail. Is that a problem?',
    answer: 'A Gmail that is the address on the filing is the desk on the record. A Gmail that is not on the filing is a different desk. The provider is not the signal. The match is.'
  },
  {
    question: 'They called me and the caller ID looks right. Do I talk about the load?',
    answer: 'Call them back on the number you looked up on the filing. The number on the screen can be spoofed. The callback goes to the desk on the record.'
  },
  {
    question: 'SPF and DKIM pass. Am I done?',
    answer: 'Those headers say the message came from that domain. A stolen mailbox passes them, because the message really did come from the real account. Call the phone on the filing. That is the second channel.'
  },
  {
    question: 'The sending domain was registered last week.',
    answer: 'Look again, and still match the address and call back. A new domain is a reason to slow down. An old domain is not a pass. A lookalike can sit registered for years.'
  },
  {
    question: 'The same thread now asks for a new bank account or a new pickup.',
    answer: 'Confirm it on a second channel, by a call to the number on the filing. The request itself is the signal. The headers on that thread can be perfect.'
  },
  {
    question: 'The dashboard is green. Do I send the rate confirmation?',
    answer: 'Green means the filing you looked up has no bad mark in that product. It does not mean the person who just wrote is that company. Match the address, then call back, then send.'
  },
  {
    question: 'Someone says I stole a load.',
    answer: 'Ask, in writing, for the original .eml and the whole thread. Line up your ELD, GPS, and proof of delivery for the hour they named. Answer in writing. The claim stays a claim until those files are attached.'
  },
  {
    question: 'A product says it is 99% accurate.',
    answer: 'Ask for the population, the period, the baseline, and a way to recompute it. A percentage with no denominator is a sentence. Three percentages in one paragraph are three separate claims.'
  },
  {
    question: 'Who holds what on a load?',
    answer: 'The census holds the filed company. The shipper holds the freight and the payment. The broker holds the rate confirmation. The carrier office holds the mailbox on the filing and may book from another city. The driver holds the truck and the proof of delivery. A vetting desk holds a report it sells. A wrong block lands on the carrier. A load sent to the wrong inbox lands on the broker and the shipper.'
  },
  {
    question: 'What does the driver know that the office does not?',
    answer: 'Where the truck was, the hours, and the signed delivery. The driver does not know who received the rate confirmation. An ELD cannot see the email. He is the one moving the freight at highway speed. The office is the one holding the inbox.'
  },
  {
    question: 'Who pays when the office gets the message wrong?',
    answer: 'The driver, and the carrier who owns the truck. A wrong report can freeze factoring. The fuel stop is where that shows up. The desk that sold the score does not buy the diesel.'
  },
  {
    question: 'What does the census record prove?',
    answer: 'Who filed the company, the phone and email on that filing, the authority, and the date of the snapshot. It does not prove who is at the keyboard today.'
  }
]
