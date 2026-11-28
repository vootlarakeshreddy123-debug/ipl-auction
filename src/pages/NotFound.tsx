import { Link } from 'react-router-dom'
import { Wordmark } from '../components/Wordmark'
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <Wordmark />
      <p className="num mt-8 text-[56px] text-accent">404</p>
      <h1 className="display mt-2 text-[26px]">That page isn’t here</h1>
      <Link to="/" className="mt-5 text-[13px] text-slate-300 underline underline-offset-2 hover:text-white">Back to the start</Link>
    </main>
  )
}
