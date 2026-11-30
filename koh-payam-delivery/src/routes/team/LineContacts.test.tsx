import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LineContacts from './LineContacts'

const listLineContacts = vi.fn()
const listPendingLineContactRequests = vi.fn()
const resolveLineContactRequest = vi.fn()
vi.mock('../../lib/api/lineContacts', () => ({
  listLineContacts: (...a: unknown[]) => listLineContacts(...a),
  listPendingLineContactRequests: (...a: unknown[]) => listPendingLineContactRequests(...a),
  resolveLineContactRequest: (...a: unknown[]) => resolveLineContactRequest(...a),
}))

const rows = [
  { phone: '0812345678', displayName: 'Somchai', createdAt: '2026-09-10T03:00:00.000Z' },
  { phone: '0899999999', displayName: 'Malee', createdAt: '2026-09-01T03:00:00.000Z' },
]

const pendingRows = [
  {
    phone: '0888888888',
    firstTime: false,
    oldDisplayName: 'Somsri (old)',
    pendingDisplayName: 'Somsri (new)',
    requestedAt: '2026-09-12T03:00:00.000Z',
  },
]

beforeEach(() => {
  listLineContacts.mockReset().mockResolvedValue(rows)
  listPendingLineContactRequests.mockReset().mockResolvedValue([])
  resolveLineContactRequest.mockReset().mockResolvedValue(undefined)
})

test('renders every contact row with phone, display name, and formatted date', async () => {
  render(<LineContacts />)
  await screen.findByText('0812345678')
  expect(screen.getByText('Somchai')).toBeInTheDocument()
  expect(screen.getByText('0899999999')).toBeInTheDocument()
  expect(screen.getByText('Malee')).toBeInTheDocument()
  // formatDateTimeTH renders a th-TH medium date+time string -- assert the
  // Thai year digits show up rather than pinning the exact formatted string.
  expect(screen.getAllByText(/2569/)).toHaveLength(2)
})

test('search box filters by phone substring, case-insensitively', async () => {
  render(<LineContacts />)
  await screen.findByText('0812345678')
  await userEvent.type(screen.getByPlaceholderText('ค้นหาเบอร์โทร / ชื่อ LINE'), '8999')
  expect(screen.queryByText('0812345678')).not.toBeInTheDocument()
  expect(screen.getByText('0899999999')).toBeInTheDocument()
})

test('search box filters by display name substring, case-insensitively', async () => {
  render(<LineContacts />)
  await screen.findByText('0812345678')
  await userEvent.type(screen.getByPlaceholderText('ค้นหาเบอร์โทร / ชื่อ LINE'), 'somchai')
  expect(screen.getByText('0812345678')).toBeInTheDocument()
  expect(screen.queryByText('0899999999')).not.toBeInTheDocument()
})

test('shows the empty state when there are zero contacts', async () => {
  listLineContacts.mockReset().mockResolvedValue([])
  render(<LineContacts />)
  expect(await screen.findByText('ยังไม่มีลูกค้าลงทะเบียน')).toBeInTheDocument()
})

test('shows a Thai error on a load failure, with no crash', async () => {
  listLineContacts.mockReset().mockRejectedValueOnce(new Error('nope'))
  render(<LineContacts />)
  expect(
    await screen.findByText('โหลดรายชื่อผู้ลงทะเบียน LINE ไม่สำเร็จ'),
  ).toBeInTheDocument()
})

test('the pending-requests section is absent when there are no pending rows', async () => {
  render(<LineContacts />)
  await screen.findByText('0812345678')
  expect(screen.queryByText('คำขอรออนุมัติ')).not.toBeInTheDocument()
})

test('shows a distinct Thai error when the pending-requests load fails, instead of looking like zero pending requests', async () => {
  listPendingLineContactRequests.mockReset().mockRejectedValueOnce(new Error('nope'))
  render(<LineContacts />)
  expect(await screen.findByText('คำขอรออนุมัติ')).toBeInTheDocument()
  expect(screen.getByText('โหลดคำขอรออนุมัติไม่สำเร็จ')).toBeInTheDocument()
})

test('renders a pending row with both display names, the phone, and formatted request date', async () => {
  listPendingLineContactRequests.mockResolvedValue(pendingRows)
  render(<LineContacts />)
  expect(await screen.findByText('คำขอรออนุมัติ')).toBeInTheDocument()
  expect(screen.getByText('0888888888')).toBeInTheDocument()
  expect(screen.getByText('Somsri (old)')).toBeInTheDocument()
  expect(screen.getByText('Somsri (new)')).toBeInTheDocument()
  expect(screen.getAllByText(/2569/).length).toBeGreaterThan(0)
})

test('approve button calls resolveLineContactRequest(phone, "approve") and removes the row on success', async () => {
  listPendingLineContactRequests.mockResolvedValueOnce(pendingRows).mockResolvedValueOnce([])
  render(<LineContacts />)
  await screen.findByText('0888888888')

  await userEvent.click(screen.getByRole('button', { name: 'อนุมัติ' }))

  expect(resolveLineContactRequest).toHaveBeenCalledWith('0888888888', 'approve')
  await waitFor(() => expect(screen.queryByText('0888888888')).not.toBeInTheDocument())
  expect(listLineContacts).toHaveBeenCalledTimes(2) // initial + refresh after decision
})

test('reject button calls resolveLineContactRequest(phone, "reject") and removes the row on success', async () => {
  listPendingLineContactRequests.mockResolvedValueOnce(pendingRows).mockResolvedValueOnce([])
  render(<LineContacts />)
  await screen.findByText('0888888888')

  await userEvent.click(screen.getByRole('button', { name: 'ปฏิเสธ' }))

  expect(resolveLineContactRequest).toHaveBeenCalledWith('0888888888', 'reject')
  await waitFor(() => expect(screen.queryByText('0888888888')).not.toBeInTheDocument())
})

test('deciding row A leaves only row A disabled while its call is in flight, unaffected by clicking row B', async () => {
  const rowB = {
    phone: '0877777777',
    oldDisplayName: 'Boonmee (old)',
    pendingDisplayName: 'Boonmee (new)',
    requestedAt: '2026-09-12T04:00:00.000Z',
  }
  listPendingLineContactRequests.mockResolvedValue([...pendingRows, rowB])

  let resolveA: () => void = () => {}
  const aPromise = new Promise<void>((resolve) => {
    resolveA = resolve
  })
  resolveLineContactRequest.mockImplementation((phone: string) =>
    phone === pendingRows[0].phone ? aPromise : Promise.resolve(undefined),
  )

  render(<LineContacts />)
  await screen.findByText('0888888888')
  await screen.findByText('0877777777')

  const approveButtons = screen.getAllByRole('button', { name: 'อนุมัติ' })
  expect(approveButtons).toHaveLength(2)

  // Click row A's approve -- its call stays pending (aPromise unresolved).
  await userEvent.click(approveButtons[0])
  expect(approveButtons[0]).toBeDisabled()

  // While A is still in flight, click row B's approve (resolves immediately).
  await userEvent.click(approveButtons[1])
  await waitFor(() => expect(resolveLineContactRequest).toHaveBeenCalledWith('0877777777', 'approve'))

  // Row A must still be disabled -- B's click/resolution must not re-enable it.
  expect(approveButtons[0]).toBeDisabled()

  resolveA()
  await waitFor(() => expect(approveButtons[0]).not.toBeDisabled())
})

test('a failed decision shows a Thai error and keeps the row in the pending section', async () => {
  listPendingLineContactRequests.mockResolvedValue(pendingRows)
  resolveLineContactRequest.mockRejectedValueOnce(new Error('บันทึกผลคำขอไม่สำเร็จ: boom'))
  render(<LineContacts />)
  await screen.findByText('0888888888')

  await userEvent.click(screen.getByRole('button', { name: 'อนุมัติ' }))

  expect(await screen.findByText('บันทึกผลคำขอไม่สำเร็จ: boom')).toBeInTheDocument()
  expect(screen.getByText('0888888888')).toBeInTheDocument()
})

test('summary: registered, waiting for approval (red when any), new in the last 7 days', async () => {
  const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
  listLineContacts.mockResolvedValue([...rows, { phone: '0800000000', displayName: 'New One', createdAt: recent }])
  listPendingLineContactRequests.mockResolvedValue(pendingRows)
  render(<LineContacts />)
  const summary = await screen.findByRole('region', { name: 'สรุป LINE' })
  expect(within(summary).getByText('ลงทะเบียนแล้ว').closest('div')).toHaveTextContent('3')
  const waiting = within(summary).getByText('รออนุมัติ').closest('div')!
  expect(waiting).toHaveTextContent('1')
  expect(waiting).toHaveClass('bg-danger-soft')
  expect(within(summary).getByText('ใหม่ 7 วันล่าสุด').closest('div')).toHaveTextContent('1')
})

test('a pending request is a card comparing the old and the new LINE account', async () => {
  listPendingLineContactRequests.mockResolvedValue(pendingRows)
  render(<LineContacts />)
  const card = (await screen.findByText('Somsri (new)')).closest('article') as HTMLElement
  expect(within(card).getByText('บัญชีเดิม')).toBeInTheDocument()
  expect(within(card).getByText('บัญชีใหม่')).toBeInTheDocument()
  expect(within(card).getByText('Somsri (old)')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'อนุมัติ' })).toBeInTheDocument()
})

test('a first-time registration says so, with only the LINE account asking (no old account to compare)', async () => {
  listPendingLineContactRequests.mockResolvedValue([
    { phone: '0877777777', firstTime: true, oldDisplayName: null, pendingDisplayName: 'Kanya', requestedAt: '2026-09-12T03:00:00.000Z' },
  ])
  render(<LineContacts />)
  const card = (await screen.findByText('Kanya')).closest('article') as HTMLElement
  expect(within(card).getByText('ลงทะเบียนครั้งแรก')).toBeInTheDocument()
  expect(within(card).queryByText('บัญชีเดิม')).not.toBeInTheDocument()
  expect(within(card).getByRole('button', { name: 'อนุมัติ' })).toBeInTheDocument()
})
