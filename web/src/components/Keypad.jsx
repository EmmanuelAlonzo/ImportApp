import React from 'react';

export default function Keypad({ onDigitPress, onClear, onDelete, activeKey = null }) {
  const digits = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['C', '0', '⌫']
  ];

  const handlePress = (key) => {
    if (navigator.vibrate) {
      try {
        navigator.vibrate(50);
      } catch (e) {
        // Safe catch for browsers blocking or not supporting vibration
      }
    }

    if (key === 'C') {
      onClear();
    } else if (key === '⌫') {
      onDelete();
    } else {
      onDigitPress(key);
    }
  };

  return (
    <div className="grid grid-cols-3 gap-3 max-w-[280px] mx-auto">
      {digits.flat().map((key) => {
        const isAction = key === 'C' || key === '⌫';
        const isPressed = activeKey === key;
        return (
          <button
            key={key}
            type="button"
            onClick={() => handlePress(key)}
            className={`h-[60px] flex items-center justify-center text-xl font-bold rounded-xl active:scale-95 transition duration-100 border select-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-800 ${
              isAction
                ? `bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white border-slate-700 active:bg-slate-700 ${
                    isPressed ? 'scale-95 bg-slate-700 text-white ring-2 ring-red-400' : ''
                  }`
                : `bg-slate-700 hover:bg-slate-600 text-white border-slate-600 active:bg-slate-600 ${
                    isPressed ? 'scale-95 bg-slate-600 ring-2 ring-red-400 brightness-110' : ''
                  }`
            }`}
          >
            {key}
          </button>
        );
      })}
    </div>
  );
}
