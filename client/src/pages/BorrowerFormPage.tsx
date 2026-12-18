import {
  faFolderOpen,
  faMoneyBill1,
  faPaperclip,
  faUser,
  faUserGroup,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { apiPost, apiPut, errorMessage } from '../api'
import Breadcrumb from '../components/Breadcrumb'
import { SelectField, TextField } from '../components/Field'
import LoanApplicationForm from '../components/LoanApplicationForm'
import PageMessage from '../components/PageMessage'
import PhotoBox from '../components/PhotoBox'
import { useToast } from '../components/toast-context'
import { todayIso } from '../format'
import { useApi } from '../hooks'
import type { Borrower, BorrowerProfile, Collateral, Guarantor, User } from '../types'

// The choices in the drop-downs.
const GENDERS = ['Male', 'Female']
const OCCUPATIONS = ['Government', 'Business', 'Private Sector', 'Farmer', 'Self Employed', 'Student', 'Other']
const ID_TYPES = ['NIDA', 'Voter ID', 'Driving Licence', 'Passport', 'Zanzibar ID', 'Other']
const PAYMENT_METHODS = ['Cash', 'Bank', 'Mobile Money'] // must match the server's list (routes/borrowers.ts)
const MAX_COLLATERALS = 20 // the server's limit too

type TabKey = 'personal' | 'guarantors' | 'collaterals' | 'attachments' | 'payment' | 'loan'

// The six tabs, as in eFinance. "ready: false" = coming in a later step.
const TABS: { key: TabKey; label: string; icon: IconDefinition; ready: boolean }[] = [
  { key: 'personal', label: 'Personal Info', icon: faUser, ready: true },
  { key: 'guarantors', label: 'Guarantors', icon: faUserGroup, ready: true },
  { key: 'collaterals', label: 'Collaterals', icon: faFolderOpen, ready: true },
  { key: 'attachments', label: 'Attachments', icon: faPaperclip, ready: false },
  { key: 'payment', label: 'Payment Method', icon: faFolderOpen, ready: true },
  { key: 'loan', label: 'Loan Application', icon: faMoneyBill1, ready: true },
]

// What the boxes hold. Everything is text while typing; the server checks and converts it.
type PersonalInfo = {
  fullName: string
  gender: string
  occupation: string
  position: string
  address1: string
  address2: string
  placeOfBirth: string
  dateOfBirth: string
  phone: string
  checkNumber: string
  idType: string
  idNumber: string
  registrationDate: string
}
type GuarantorFields = { fullName: string; address: string; phone: string; relationship: string }
type CollateralFields = { rowId: number; itemName: string; value: string }
type PaymentFields = { paymentMethod: string; bankName: string; accountNumber: string }

// Fills the boxes from a saved borrower, or leaves them empty for a new one.
function personalFrom(borrower?: Borrower): PersonalInfo {
  return {
    fullName: borrower?.fullName ?? '',
    gender: borrower?.gender ?? '',
    occupation: borrower?.occupation ?? '',
    position: borrower?.position ?? '',
    address1: borrower?.address1 ?? '',
    address2: borrower?.address2 ?? '',
    placeOfBirth: borrower?.placeOfBirth ?? '',
    dateOfBirth: borrower?.dateOfBirth ?? '',
    phone: borrower?.phone ?? '',
    checkNumber: borrower?.checkNumber ?? '',
    idType: borrower?.idType ?? '',
    idNumber: borrower?.idNumber ?? '',
    registrationDate: borrower?.registrationDate ?? todayIso(), // today, as in eFinance
  }
}

function guarantorsFrom(saved: Guarantor[] = []): GuarantorFields[] {
  return [1, 2].map((slot) => {
    const guarantor = saved.find((item) => item.slot === slot)
    return {
      fullName: guarantor?.fullName ?? '',
      address: guarantor?.address ?? '',
      phone: guarantor?.phone ?? '',
      relationship: guarantor?.relationship ?? '',
    }
  })
}

// Each collateral row gets its own number, so removing one row never mixes up the others.
let nextRowId = 1
function collateralRow(itemName = '', value = ''): CollateralFields {
  return { rowId: nextRowId++, itemName, value }
}

function collateralsFrom(saved: Collateral[] = []): CollateralFields[] {
  const rows = saved.map((item) => collateralRow(item.itemName, item.value === null ? '' : String(item.value)))
  return rows.length > 0 ? rows : [collateralRow()]
}

function paymentFrom(borrower?: Borrower): PaymentFields {
  return {
    paymentMethod: borrower?.paymentMethod ?? '',
    bankName: borrower?.bankName ?? '',
    accountNumber: borrower?.accountNumber ?? '',
  }
}

// Keeps an older saved value selectable even if it is no longer in the list.
function withCurrent(options: string[], current: string): string[] {
  return current && !options.includes(current) ? [...options, current] : options
}

type PageProps = { user: User; branchId: number | null }

// Add Borrower (#/borrowers/new) and Edit Borrower (#/borrowers/16/edit) share this screen.
// When editing, the saved details are loaded first and put in the boxes.
function BorrowerFormPage({ user, branchId }: PageProps) {
  const { id } = useParams()
  const { data, error, reload } = useApi<BorrowerProfile>(id ? `/api/borrowers/${id}` : null)

  let content
  if (!id) content = <BorrowerForm key="new" profile={null} user={user} branchId={branchId} />
  else if (error) content = <PageMessage text={error} onRetry={reload} />
  else if (!data || data.borrower.id !== Number(id)) content = <PageMessage text="Loading…" />
  // key: a different borrower gets a fresh form, never the previous one's boxes.
  else content = <BorrowerForm key={id} profile={data} user={user} branchId={branchId} />

  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title="Borrowers Details" small />
        {content}
      </div>
    </div>
  )
}

type FormProps = { profile: BorrowerProfile | null; user: User; branchId: number | null }

function BorrowerForm({ profile, user, branchId }: FormProps) {
  const navigate = useNavigate()
  const toast = useToast()
  const borrowerId = profile?.borrower.id ?? null // null until Personal Info is saved
  const [tab, setTab] = useState<TabKey>('personal')
  const [info, setInfo] = useState(() => personalFrom(profile?.borrower))
  const [guarantors, setGuarantors] = useState(() => guarantorsFrom(profile?.guarantors))
  const [collaterals, setCollaterals] = useState(() => collateralsFrom(profile?.collaterals))
  const [savedCollateralCount, setSavedCollateralCount] = useState(profile?.collaterals.length ?? 0)
  const [payment, setPayment] = useState(() => paymentFrom(profile?.borrower))
  const [busy, setBusy] = useState(false) // true while saving: buttons wait

  // Runs a save; any problem the server reports is shown in a red notification.
  async function run(work: () => Promise<void>) {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  function openTab(key: TabKey) {
    const target = TABS.find((item) => item.key === key)
    if (target && !target.ready) toast.info(`${target.label}: coming soon`)
    else setTab(key)
  }

  // ---- Personal Info ----

  const changeInfo = (name: keyof PersonalInfo) => (value: string) =>
    setInfo((current) => ({ ...current, [name]: value }))

  // SAVE DETAILS stays grey until the starred boxes are filled.
  const personalReady =
    info.fullName.trim() !== '' && info.gender !== '' && info.occupation !== '' && info.registrationDate !== ''

  function savePersonal() {
    void run(async () => {
      if (borrowerId === null) {
        const { borrower } = await apiPost<{ borrower: Borrower }>('/api/borrowers', { ...info, branchId })
        toast.success('Saved successfully')
        // The borrower now has an address of their own, so reloading can't save them twice.
        navigate(`/borrowers/${borrower.id}/edit`, { replace: true })
      } else {
        await apiPut(`/api/borrowers/${borrowerId}`, info)
        toast.success('Saved successfully')
      }
    })
  }

  // ---- Guarantors ----

  const changeGuarantor = (index: number, name: keyof GuarantorFields) => (value: string) =>
    setGuarantors((list) => list.map((item, i) => (i === index ? { ...item, [name]: value } : item)))

  const guarantorsReady = guarantors[0].fullName.trim() !== '' // Guarantor 1 is required

  function saveGuarantors() {
    void run(async () => {
      await apiPut(`/api/borrowers/${borrowerId}/guarantors`, { guarantors })
      toast.success('Saved successfully')
      setTab('collaterals')
    })
  }

  // ---- Collaterals ----

  const changeCollateral = (rowId: number, name: 'itemName' | 'value') => (value: string) =>
    setCollaterals((rows) => rows.map((row) => (row.rowId === rowId ? { ...row, [name]: value } : row)))

  const filledCollaterals = collaterals.filter((row) => row.itemName.trim() || row.value.trim())
  // NEXT needs every used row to have an item name, and something to save
  // (or saved collaterals being removed).
  const collateralsReady =
    collaterals.every((row) => row.itemName.trim() !== '' || row.value.trim() === '') &&
    (filledCollaterals.length > 0 || savedCollateralCount > 0)

  function saveCollaterals() {
    void run(async () => {
      await apiPut(`/api/borrowers/${borrowerId}/collaterals`, {
        collaterals: collaterals.map(({ itemName, value }) => ({ itemName, value })),
      })
      setSavedCollateralCount(filledCollaterals.length)
      toast.success('Saved successfully')
      setTab('payment')
    })
  }

  // ---- Payment Method ----

  const changePayment = (name: keyof PaymentFields) => (value: string) =>
    setPayment((current) => ({ ...current, [name]: value }))

  function savePayment() {
    void run(async () => {
      await apiPut(`/api/borrowers/${borrowerId}/payment-method`, payment)
      toast.success('Saved successfully')
      setTab('loan') // last step, as in eFinance: the loan application (or Skip)
    })
  }

  return (
    <div className="card form-card">
      <nav className="tabs" aria-label="Borrower details">
        {TABS.map((item) => {
          const locked = borrowerId === null && item.key !== 'personal'
          return (
            <button
              key={item.key}
              type="button"
              className={item.key === tab ? 'tab is-active' : 'tab'}
              aria-current={item.key === tab ? 'step' : undefined}
              disabled={locked}
              title={locked ? 'Save the personal info first' : undefined}
              onClick={() => openTab(item.key)}
            >
              <FontAwesomeIcon icon={item.icon} /> {item.label}
            </button>
          )
        })}
      </nav>

      {tab === 'personal' && (
        <form
          className="form-grid"
          noValidate
          onSubmit={(event) => {
            event.preventDefault() // stop the browser reloading the page
            if (personalReady && !busy) savePersonal()
          }}
        >
          <div className="form-photo">
            <PhotoBox />
          </div>

          <div className="form-fields">
            <TextField
              label="Full name"
              required
              maxLength={150}
              placeholder="First name Middle name Last name"
              value={info.fullName}
              onChange={changeInfo('fullName')}
            />
            <SelectField label="Gender" required options={GENDERS} value={info.gender} onChange={changeInfo('gender')} />
            <div className="form-row">
              <SelectField
                label="Occupation"
                required
                options={withCurrent(OCCUPATIONS, info.occupation)}
                value={info.occupation}
                onChange={changeInfo('occupation')}
              />
              <TextField
                label="Position"
                maxLength={100}
                placeholder="Enter position"
                value={info.position}
                onChange={changeInfo('position')}
              />
            </div>
            <TextField
              label="Address 1"
              maxLength={255}
              placeholder="Enter address 1"
              value={info.address1}
              onChange={changeInfo('address1')}
            />
            <TextField
              label="Address 2"
              maxLength={255}
              placeholder="Enter address 2"
              value={info.address2}
              onChange={changeInfo('address2')}
            />
            <div className="form-row is-wide-first">
              <TextField
                label="Place of Birth"
                maxLength={100}
                placeholder="Enter place of birth"
                value={info.placeOfBirth}
                onChange={changeInfo('placeOfBirth')}
              />
              <TextField label="Date Of Birth" type="date" value={info.dateOfBirth} onChange={changeInfo('dateOfBirth')} />
            </div>
            <TextField
              label="Phone"
              type="tel"
              inputMode="tel"
              maxLength={20}
              placeholder="Enter phone number"
              value={info.phone}
              onChange={changeInfo('phone')}
            />
            {/* Only government employees have a check number (as in eFinance). */}
            {info.occupation === 'Government' && (
              <TextField
                label="Check Number"
                maxLength={50}
                placeholder="Enter check number"
                value={info.checkNumber}
                onChange={changeInfo('checkNumber')}
              />
            )}
            <div className="form-row">
              <SelectField
                label="ID Type"
                options={withCurrent(ID_TYPES, info.idType)}
                value={info.idType}
                onChange={changeInfo('idType')}
              />
              <TextField
                label="ID Number"
                maxLength={50}
                placeholder="Enter ID number"
                value={info.idNumber}
                onChange={changeInfo('idNumber')}
              />
            </div>
            <TextField
              label="Registration Date"
              required
              type="date"
              value={info.registrationDate}
              onChange={changeInfo('registrationDate')}
            />

            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={!personalReady || busy}>
                {borrowerId === null ? 'Save details' : 'Update details'}
              </button>
              {borrowerId !== null && (
                <button type="button" className="btn btn-primary" onClick={() => setTab('guarantors')}>
                  Next
                </button>
              )}
            </div>
          </div>
        </form>
      )}

      {tab === 'guarantors' && (
        <div className="form-grid">
          {guarantors.map((guarantor, index) => (
            <div className="form-block" key={index}>
              <div className="form-photo">
                <PhotoBox />
              </div>
              <div className="form-fields">
                <h2 className="form-heading">Guarantor {index + 1}</h2>
                <TextField
                  floating
                  label="Full name"
                  required={index === 0}
                  maxLength={150}
                  value={guarantor.fullName}
                  onChange={changeGuarantor(index, 'fullName')}
                />
                <TextField
                  floating
                  label="Address"
                  maxLength={255}
                  value={guarantor.address}
                  onChange={changeGuarantor(index, 'address')}
                />
                <TextField
                  floating
                  label="Phone"
                  type="tel"
                  inputMode="tel"
                  maxLength={20}
                  value={guarantor.phone}
                  onChange={changeGuarantor(index, 'phone')}
                />
                <TextField
                  floating
                  label="Relationship"
                  maxLength={50}
                  value={guarantor.relationship}
                  onChange={changeGuarantor(index, 'relationship')}
                />
              </div>
            </div>
          ))}

          <div className="form-fields">
            <div className="form-actions is-end">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!guarantorsReady || busy}
                onClick={saveGuarantors}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'collaterals' && (
        <div className="form-grid">
          <div className="form-fields">
            {collaterals.map((row, index) => (
              <div className="form-subgroup" key={row.rowId}>
                <div className="form-heading-row">
                  <h2 className="form-heading">Collateral {index + 1}</h2>
                  {collaterals.length > 1 && (
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setCollaterals((rows) => rows.filter((item) => item.rowId !== row.rowId))}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <TextField
                  floating
                  label="Item Name"
                  required
                  maxLength={150}
                  value={row.itemName}
                  onChange={changeCollateral(row.rowId, 'itemName')}
                />
                <TextField
                  floating
                  label="Value"
                  inputMode="decimal"
                  maxLength={20}
                  value={row.value}
                  onChange={changeCollateral(row.rowId, 'value')}
                />
              </div>
            ))}

            <div>
              <button
                type="button"
                className="btn btn-plain"
                disabled={collaterals.length >= MAX_COLLATERALS}
                onClick={() => setCollaterals((rows) => [...rows, collateralRow()])}
              >
                Add new
              </button>
            </div>

            <div className="form-actions">
              <button type="button" className="btn btn-small" onClick={() => setTab('payment')}>
                Skip
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!collateralsReady || busy}
                onClick={saveCollaterals}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'payment' && (
        <div className="form-grid">
          <div className="form-fields">
            <SelectField
              floating
              label="Payment Method"
              required
              options={PAYMENT_METHODS}
              value={payment.paymentMethod}
              onChange={changePayment('paymentMethod')}
            />
            <TextField
              floating
              label="Bank Name"
              maxLength={100}
              value={payment.bankName}
              onChange={changePayment('bankName')}
            />
            <TextField
              floating
              label="Acc Number"
              maxLength={50}
              value={payment.accountNumber}
              onChange={changePayment('accountNumber')}
            />
            <div className="form-actions is-end">
              <button
                type="button"
                className="btn btn-primary"
                disabled={payment.paymentMethod === '' || busy}
                onClick={savePayment}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Skip finishes without a loan and opens the profile; SUBMIT opens the new loan. */}
      {tab === 'loan' && profile && (
        <LoanApplicationForm
          borrower={{ ...profile.borrower, fullName: info.fullName.trim() || profile.borrower.fullName }}
          user={user}
          onSubmitted={(loanId) => navigate(`/loans/${loanId}`)}
          onSkip={() => navigate(`/borrowers/${profile.borrower.id}`)}
        />
      )}
    </div>
  )
}

export default BorrowerFormPage
