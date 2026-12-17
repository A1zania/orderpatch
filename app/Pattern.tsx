export default function Pattern() {
  return (
    <svg
      className="pattern"
      viewBox="0 0 260 150"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <pattern id="grid" width="12" height="12" patternUnits="userSpaceOnUse">
          <path d="M12 0H0V12" stroke="#c5d9c7" strokeWidth=".8" />
        </pattern>
        <pattern
          id="hatch"
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(36)"
        >
          <path d="M0 0V4" stroke="#007450" strokeWidth="1.5" />
        </pattern>
      </defs>
      <path fill="url(#grid)" d="M0 0h260v150H0z" />
      <g
        stroke="#1b5340"
        strokeWidth="1.45"
        strokeLinejoin="round"
        transform="rotate(-9 122 76)"
      >
        <path
          d="M59 41 100 16Q118 28 140 16L182 40 164 73 151 65V135H88V65L76 73Z"
          fill="url(#hatch)"
          transform="translate(5 5)"
        />
        <path
          d="M59 41 100 16Q118 28 140 16L182 40 164 73 151 65V135H88V65L76 73Z"
          fill="#fffff9"
        />
        <path
          d="M100 16Q119 29 140 16Q135 39 120 39Q104 39 100 16Z"
          fill="#d9f2a7"
        />
        <path
          d="M96 19C101 52 138 53 144 19M88 65Q91 46 81 28M151 65Q146 46 158 26M63 39L80 70M176 37L160 70M88 129H151"
          strokeWidth="1"
        />
        <path
          d="M89 126H150M84 27Q96 46 91 65M155 27Q144 45 148 65"
          strokeDasharray="2 3"
          strokeWidth=".8"
        />
        <path d="M125 55H143V70L134 74L125 70Z" fill="#d9f2a7" />
        <path d="M125 59H143" />
      </g>
      <g stroke="#007451" strokeWidth="1.3">
        <path
          d="M28 38v88m-5-88h10m-10 88h10M32 38h27M32 126h42"
          strokeDasharray="3 3"
        />
        <path d="m25 44 3-6 3 6m-6 76 3 6 3-6" />
        <path d="M173 27q44-20 44 26q0 20-13 32" strokeWidth="1.6" />
        <path d="m199 74 4 13 13-6" strokeWidth="2" />
      </g>
      <g transform="rotate(12 202 110)">
        <path
          d="M175 94H229V126H175L163 110Z"
          fill="#d9f2a7"
          stroke="#185340"
          strokeWidth="1.5"
        />
        <circle cx="173" cy="110" r="2.6" fill="white" stroke="#185340" />
        <path
          d="M186 103 197 117M197 103 186 117M204 103V117H216"
          stroke="#185340"
          strokeWidth="2.8"
        />
      </g>
    </svg>
  );
}
