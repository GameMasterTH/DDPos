export default function StatusPill({ active }: { active: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap ${
        active
          ? "bg-[#E1EDDE] text-[#28632D]"
          : "bg-[#EFEBE7] text-[#5F554F]"
      }`}>
      {active ? "ใช้งานอยู่" : "ปิดใช้งาน"}
    </span>
  );
}
