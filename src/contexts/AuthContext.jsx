import { createContext, useContext, useEffect, useState } from 'react'
import {
  auth,
  onAuthStateChanged,
  login as localLogin,
  register as localRegister,
  logout as localLogout,
} from '../offline/localAuth.js'

// Local profiles (src/offline/localAuth.js) replace the former Firebase
// accounts. Same context shape as before, so consumers are unchanged.
const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(auth.currentUser)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const unsubscribe = onAuthStateChanged((u) => {
      setUser(u)
      setLoading(false)
    })
    return unsubscribe
  }, [])

  const login = (email, password) => localLogin(email, password)
  const register = (email, password) => localRegister(email, password)
  const logout = () => localLogout()

  // userId is the part of email before @, matching the original convention.
  const userId = user?.email ? user.email.split('@')[0] : null

  return (
    <AuthContext.Provider value={{ user, userId, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
