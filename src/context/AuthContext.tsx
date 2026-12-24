import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { auth, googleAuthProvider, verifyFirestoreConnection } from '../lib/firebase';
import {
  bootstrapUserWorkspace,
  DEFAULT_COMPANY_ID,
  fetchCompanyAndSettings,
  fetchUserPrivateContact,
  FirestoreCompany,
  FirestoreCompanySettings,
  FirestoreRoleDefinition,
  FirestoreUserPrivateInfo,
  FirestoreUserProfile,
  subscribeRoles,
  subscribeUserProfile,
} from '../services/hrmsFirestore';
import { UserRole } from '../types/hrms';

interface AuthContextValue {
  firebaseUser: User | null;
  userProfile: FirestoreUserProfile | null;
  privateContact: FirestoreUserPrivateInfo | null;
  company: FirestoreCompany | null;
  companySettings: FirestoreCompanySettings | null;
  roles: FirestoreRoleDefinition[];
  authLoading: boolean;
  authError: string | null;
  previewRole: UserRole | null;
  effectiveRole: UserRole;
  setPreviewRole: (role: UserRole | null) => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<FirestoreUserProfile | null>(null);
  const [privateContact, setPrivateContact] = useState<FirestoreUserPrivateInfo | null>(null);
  const [company, setCompany] = useState<FirestoreCompany | null>(null);
  const [companySettings, setCompanySettings] = useState<FirestoreCompanySettings | null>(null);
  const [roles, setRoles] = useState<FirestoreRoleDefinition[]>([]);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);

  const loadWorkspaceExtras = useCallback(async (uid: string, companyId: string) => {
    try {
      const [contact, companyData] = await Promise.all([
        fetchUserPrivateContact(uid),
        fetchCompanyAndSettings(companyId),
      ]);
      setPrivateContact(contact);
      setCompany(companyData.company);
      setCompanySettings(companyData.settings);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to load workspace details.');
    }
  }, []);

  useEffect(() => {
    let unsubscribeProfile: (() => void) | undefined;
    let unsubscribeRoles: (() => void) | undefined;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubscribeProfile) unsubscribeProfile();
      if (unsubscribeRoles) unsubscribeRoles();

      setFirebaseUser(user);
      setAuthError(null);
      setPreviewRole(null);

      if (!user) {
        setUserProfile(null);
        setPrivateContact(null);
        setCompany(null);
        setCompanySettings(null);
        setRoles([]);
        setAuthLoading(false);
        return;
      }

      setAuthLoading(true);
      try {
        void verifyFirestoreConnection();
        const profile = await bootstrapUserWorkspace(user);
        setUserProfile(profile);
        await loadWorkspaceExtras(user.uid, profile.companyId || DEFAULT_COMPANY_ID);

        unsubscribeProfile = subscribeUserProfile(
          user.uid,
          (nextProfile) => {
            if (nextProfile) {
              setUserProfile((prev) => {
                if (
                  prev &&
                  prev.uid === nextProfile.uid &&
                  prev.role === nextProfile.role &&
                  prev.companyId === nextProfile.companyId &&
                  prev.companyOwnerUid === nextProfile.companyOwnerUid &&
                  prev.status === nextProfile.status &&
                  prev.displayName === nextProfile.displayName &&
                  prev.department === nextProfile.department &&
                  prev.jobTitle === nextProfile.jobTitle
                ) {
                  return prev;
                }
                return nextProfile;
              });
            }
          },
          (err) => setAuthError(err.message)
        );

        unsubscribeRoles = subscribeRoles(
          (nextRoles) => setRoles(nextRoles),
          (err) => setAuthError(err.message)
        );
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Authentication initialization failed.');
      } finally {
        setAuthLoading(false);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeProfile) unsubscribeProfile();
      if (unsubscribeRoles) unsubscribeRoles();
    };
  }, [loadWorkspaceExtras]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
      setAuthError(message);
      setAuthLoading(false);
    }
  };

  const signOutUser = async () => {
    setAuthError(null);
    setPreviewRole(null);
    await signOut(auth);
  };

  const refreshWorkspace = async () => {
    if (!firebaseUser || !userProfile) return;
    await loadWorkspaceExtras(firebaseUser.uid, userProfile.companyId);
  };

  const realRole = userProfile?.role ?? UserRole.EMPLOYEE;
  const effectiveRole =
    realRole === UserRole.SUPER_ADMIN && previewRole ? previewRole : realRole;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        userProfile,
        privateContact,
        company,
        companySettings,
        roles,
        authLoading,
        authError,
        previewRole,
        effectiveRole,
        setPreviewRole: (role) => {
          if (realRole === UserRole.SUPER_ADMIN) {
            setPreviewRole(role);
          }
        },
        signInWithGoogle,
        signOutUser,
        refreshWorkspace,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
