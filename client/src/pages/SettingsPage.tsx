import { faCloudArrowUp } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import Breadcrumb from '../components/Breadcrumb'
import { useToast } from '../components/toast-context'
import { COMPANY_NAME, CURRENCY } from '../config'

// The tabs along the top. Only System is built so far; the others say "coming soon".
const TABS = ['System', 'Branches', 'Loan Products', 'Payment Modes', 'Fees & Penalties', 'Users & Roles', 'Templates']
const OPEN_TAB = 'System'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

// One setting. Its name is the label above the box. Kept in the same shape EMS stores settings in
// (name, type, list of choices), so it can become one row of a database table later.
type Field = {
  name: string
  type: 'text' | 'email' | 'tel' | 'number' | 'select'
  options?: string[] // the choices, for 'select'
  hint?: string // grey example text shown while the box is empty
}

type Section = { title: string; intro: string; fields: Field[] }

// The System tab: each section has a title and a short explanation on the left
// and its settings in a white card on the right.
const SECTIONS: Section[] = [
  {
    title: 'General',
    intro: 'Company information. It appears on receipts, loan agreements and reports.',
    fields: [
      { name: 'Business name', type: 'text' },
      { name: 'Address', type: 'text', hint: 'P.O. Box 123, Tanga' },
      { name: 'Phone', type: 'tel', hint: '+255 7XX XXX XXX' },
      { name: 'Email', type: 'email' },
      { name: 'Website', type: 'text' },
      { name: 'Receipt address appearance', type: 'select', options: ['Top', 'Bottom'] },
      { name: 'Currency', type: 'select', options: ['TZS', 'KES', 'UGX', 'USD'] },
      { name: 'Client number format', type: 'text', hint: 'CL-0001' },
    ],
  },
  {
    title: 'Loan Defaults',
    intro: 'Filled in for you when a new loan is created. Each loan product can change them.',
    fields: [
      { name: 'Interest rate (% per month)', type: 'number' },
      { name: 'Interest method', type: 'select', options: ['Flat rate', 'Reducing balance'] },
      { name: 'Repayment frequency', type: 'select', options: ['Monthly', 'Weekly', 'Daily'] },
      { name: 'Grace period (days)', type: 'number' },
      { name: 'Late penalty (% of missed instalment)', type: 'number' },
      { name: 'Financial year starts', type: 'select', options: MONTHS },
    ],
  },
  {
    title: 'Mobile Money & Bank',
    intro: 'Where clients pay their loans and savings. Printed on receipts and payment reminders.',
    fields: [
      { name: 'M-Pesa Lipa number', type: 'number' },
      { name: 'Airtel Money Lipa number', type: 'number' },
      { name: 'Mixx by Yas (Tigo Pesa) Lipa number', type: 'number' },
      { name: 'Bank name', type: 'text' },
      { name: 'Bank account number', type: 'text' },
    ],
  },
]

// Starting values: drop-downs show their first choice, text boxes start empty,
// except the company name and currency, which come from config.ts.
function startingValues() {
  const values: Record<string, string> = {}
  for (const section of SECTIONS) {
    for (const field of section.fields) values[field.name] = field.options?.[0] ?? ''
  }
  values['Business name'] = COMPANY_NAME
  values['Currency'] = CURRENCY
  return values
}

// "Interest rate (% per month)" → "interest-rate-per-month", used to link each label to its box.
function toId(name: string) {
  return 'setting-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

// Settings screen: "Home › Settings", the tabs, then the sections (each with its explanation on the left).
// Changes are kept only while the screen is open; saving to the database is the next step.
function SettingsPage() {
  const toast = useToast()
  const [values, setValues] = useState(startingValues)

  function change(name: string, value: string) {
    setValues((current) => ({ ...current, [name]: value }))
  }

  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title="Settings" />

        <nav className="tabs set-tabs" aria-label="Settings tabs">
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              className={tab === OPEN_TAB ? 'tab is-active' : 'tab'}
              aria-current={tab === OPEN_TAB ? 'page' : undefined}
              onClick={() => tab !== OPEN_TAB && toast.info(`${tab}: coming soon`)}
            >
              {tab}
            </button>
          ))}
        </nav>

        {SECTIONS.map((section, index) => (
          <section className="set-section" key={section.title}>
            <div>
              <h2 className="set-section-title">{section.title}</h2>
              <p className="set-section-intro">{section.intro}</p>
            </div>

            <div className="set-card">
              {section.fields.map((field) => (
                <div className="set-field" key={field.name}>
                  <label htmlFor={toId(field.name)}>{field.name}</label>
                  {field.type === 'select' ? (
                    <select
                      id={toId(field.name)}
                      value={values[field.name]}
                      onChange={(event) => change(field.name, event.target.value)}
                    >
                      {(field.options ?? []).map((option) => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={toId(field.name)}
                      // Numbers use a plain text box with the number keyboard on phones
                      // (a real number box changes the value when you scroll over it).
                      type={field.type === 'number' ? 'text' : field.type}
                      inputMode={field.type === 'number' ? 'decimal' : undefined}
                      // Stops the browser filling in your personal address or phone here.
                      autoComplete="off"
                      placeholder={field.hint}
                      value={values[field.name]}
                      onChange={(event) => change(field.name, event.target.value)}
                    />
                  )}
                </div>
              ))}

              {/* The logo upload sits at the end of the General card, as in EMS. */}
              {index === 0 && (
                <button type="button" className="set-upload" onClick={() => toast.info('Upload logo: coming soon')}>
                  <FontAwesomeIcon icon={faCloudArrowUp} /> Upload logo
                </button>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

export default SettingsPage
