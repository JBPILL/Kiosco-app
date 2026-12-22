import { forwardRef } from 'react'
import type { ButtonHTMLAttributes } from 'react'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning' | 'teal' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
  fullWidth?: boolean
  loading?: boolean
}

const variantStyles = {
  primary:
    'border border-indigo-300 dark:border-indigo-400/90 bg-indigo-50/85 hover:bg-indigo-100 dark:bg-indigo-800/85 dark:hover:bg-indigo-700/95 text-indigo-800 dark:text-indigo-50 active:bg-indigo-200/70 shadow-2xs',
  secondary:
    'border border-gray-300 dark:border-gray-500 bg-white/85 hover:bg-gray-100 dark:bg-gray-700/90 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-50 active:bg-gray-200/70 shadow-2xs',
  danger:
    'border border-red-300 dark:border-red-400/85 bg-red-50/85 hover:bg-red-100 dark:bg-red-900/85 dark:hover:bg-red-800/95 text-red-800 dark:text-red-50 active:bg-red-200/70 shadow-2xs',
  success:
    'border border-emerald-300 dark:border-emerald-400/90 bg-emerald-50/85 hover:bg-emerald-100 dark:bg-emerald-900/90 dark:hover:bg-emerald-800/95 text-emerald-800 dark:text-emerald-50 active:bg-emerald-200/70 shadow-2xs',
  warning:
    'border border-amber-300 dark:border-amber-400/85 bg-amber-50/90 hover:bg-amber-100 dark:bg-amber-900/85 dark:hover:bg-amber-800/95 text-amber-800 dark:text-amber-50 active:bg-amber-200/70 shadow-2xs',
  teal:
    'border border-teal-300 dark:border-teal-400/90 bg-teal-50/90 hover:bg-teal-100 dark:bg-teal-900/90 dark:hover:bg-teal-800/95 text-teal-800 dark:text-teal-50 active:bg-teal-200/70 shadow-2xs',
  ghost:
    'border border-transparent hover:border-gray-300 dark:hover:border-gray-500 bg-transparent text-gray-600 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700/80 active:bg-gray-200 dark:active:bg-gray-600',
}

const sizeStyles = {
  sm: 'min-h-9 px-3 py-1.5 text-xs',
  md: 'min-h-10 px-3.5 py-2 text-xs sm:text-sm',
  lg: 'min-h-11 px-5 py-2.5 text-sm sm:text-base',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      fullWidth = false,
      loading = false,
      disabled,
      className = '',
      children,
      ...props
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        data-variant={variant}
        className={`
          inline-flex items-center justify-center gap-1.5
          font-bold rounded-xl transition-all duration-150 cursor-pointer
          active:scale-[0.98] disabled:active:scale-100
          disabled:opacity-50 disabled:cursor-not-allowed
          ${variantStyles[variant]}
          ${sizeStyles[size]}
          ${fullWidth ? 'w-full' : ''}
          ${className}
        `}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        )}
        {children}
      </button>
    )
  }
)

Button.displayName = 'Button'
