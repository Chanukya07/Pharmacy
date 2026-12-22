const style = { DRAFT: "bg-amber-100 text-amber-800", APPROVED: "bg-green-100 text-green-800", CANCELLED: "bg-red-100 text-red-800" };
export default function StatusBadge({ status }: { status: keyof typeof style }) {
  return <span className={`badge ${style[status]}`}>{status[0] + status.slice(1).toLowerCase()}</span>;
}
