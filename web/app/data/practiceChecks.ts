/** Compact checks taken from the 2026 playbooks (posts 02, 04, and 05). Each step is something a desk can do with the filing and the message in hand. */

export interface PracticeCheck {
  title: string
  steps: string[]
  from: string
}

export const practiceChecks: PracticeCheck[] = [
  {
    title: 'Match the address to the filing',
    steps: [
      'Look up the USDOT or MC on the public record.',
      'Compare the address that just wrote to you with the email on that filing.',
      'A mailbox that is the one on the filing is the desk on the record. A mailbox that is not on the filing is a different desk.'
    ],
    from: 'Playbook 02 and 04, October 2026'
  },
  {
    title: 'Call back the number you looked up',
    steps: [
      'Use the phone on the federal record, not the number in the email and not the caller ID.',
      'Ask that desk if they know this load.',
      'If they do not know the load, stop. The same call works for a carrier checking a broker and a broker checking a carrier.'
    ],
    from: 'Playbook 02 and 04, October 2026'
  },
  {
    title: 'Keep the original message',
    steps: [
      'Save the mail as a .eml file, attached, so the headers stay intact.',
      'Read Authentication-Results for SPF and DKIM, and compare Reply-To with From.',
      'A screenshot drops the headers. A new domain is a reason to look again. An old domain is not a pass.'
    ],
    from: 'Playbook 04 and 05, October 2026'
  },
  {
    title: 'A stolen mailbox still passes the headers',
    steps: [
      'SPF and DKIM pass when the real mailbox is the one sending.',
      'The callback to the number on the filing is the second channel.',
      'A passkey or a second factor on the dispatch mailbox is the lock that desk sets for itself.'
    ],
    from: 'Playbook 02, updated November 2026'
  },
  {
    title: 'An accusation arrives in writing',
    steps: [
      'Ask for the original .eml and the full thread, in writing.',
      'Line up your ELD, GPS, and proof of delivery for the hour they named.',
      'Answer in writing. The claim stays a claim until the message and the record are attached.'
    ],
    from: 'Playbook 05, October 2026'
  }
]
