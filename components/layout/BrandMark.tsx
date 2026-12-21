interface BrandMarkProps {
  size?: number;
  className?: string;
}

export default function BrandMark({ size = 32, className = "" }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}>
      {/* Cupcake wrapper */}
      <path
        d="M10.5 22.5L13 33C13.3 34.2 14.3 35 15.5 35H24.5C25.7 35 26.7 34.2 27 33L29.5 22.5H10.5Z"
        fill="#D9945E"
        stroke="#4A2A1A"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M15.5 22.5L16.5 35M20 22.5V35M24.5 22.5L23.5 35"
        stroke="#B8703E"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Frosting */}
      <path
        d="M9 22.5C9 18.9 11.7 16 15 16C15.6 13.1 17.6 11 20 11C22.4 11 24.4 13.1 25 16C28.3 16 31 18.9 31 22.5C31 23.9 29.9 25 28.5 25H11.5C10.1 25 9 23.9 9 22.5Z"
        fill="#FFF4EC"
        stroke="#4A2A1A"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 19.5C16.5 21 18.5 21 20 19.5C21.5 21 23.5 21 25.5 19.5"
        stroke="#F0D2BC"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {/* Cherry */}
      <circle cx="20" cy="9.5" r="3.2" fill="#C9464B" stroke="#4A2A1A" strokeWidth="1.3" />
      <path
        d="M21.2 6.8C22 5.2 23.4 4.5 25 4.5"
        stroke="#4A2A1A"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="18.9" cy="8.4" r="0.9" fill="#FFD6D7" />
    </svg>
  );
}
