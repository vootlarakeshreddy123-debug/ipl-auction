
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'

export default function AuthCallback() {
  const navigate = useNavigate()
  const [message, setMessage] = useState('Verifying your email...')
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    let active = true

    async function verifyEmail() {
      const { data, error } = await supabase.auth.getSession()

      if (!active) return

      if (error) {
        setErrorMessage(error.message)
        setMessage('Email verification failed.')
        return
      }

      if (data.session) {
        setMessage('Email verified successfully! Redirecting...')
        navigate('/admin', { replace: true })
        return
      }

      setMessage('Unable to establish your session.')
      setErrorMessage(
        'Please try opening the latest confirmation email. If the problem continues, contact the administrator.'
      )
    }

    verifyEmail()

    return () => {
      active = false
    }
  }, [navigate])

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="w-full max-w-md text-center">
        <h1 className="text-3xl font-bold mb-4">
          IPL Auction
        </h1>

        <p className="text-lg">
          {message}
        </p>

        {errorMessage && (
          <p className="mt-4 text-red-500">
            {errorMessage}
          </p>
        )}
      </div>
    </main>
  )
}
