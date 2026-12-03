import React, { useState } from 'react';
import {
  View, Text, TextInput, Pressable, ActivityIndicator, KeyboardAvoidingView,
  ScrollView, Platform, StyleSheet,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import { Banner, MfpIllustration } from '../../components/Common';
import { authApi } from '../../services/apiClient';

const DEMO_ADMIN_EMAIL = 'admin@sharp.demo';
const DEMO_ADMIN_PASS = 'Admin@123';
const DEMO_SALES_EMAIL = 'aarav.mehta@sharp.demo';
const DEMO_SALES_PASS = 'Sales@123';

export function LoginScreen({ onSignedIn, notice, isOffline }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function fillDemo(nextEmail, nextPass) {
    setEmail(nextEmail);
    setPassword(nextPass);
    setFieldError('');
    setAuthError('');
  }

  async function handleSignIn() {
    setFieldError('');
    setAuthError('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setFieldError('Enter a valid email address.');
      return;
    }
    if (!password) {
      setFieldError('Enter your password.');
      return;
    }
    if (isOffline) {
      setAuthError('You appear to be offline. First sign-in requires an internet connection.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await authApi.login(trimmedEmail, password);
      await onSignedIn(response.data);
    } catch (error) {
      if (error.kind === 'network' || error.kind === 'timeout') {
        setAuthError(error.message);
      } else if (error.kind === 'auth' || error.kind === 'forbidden' || error.kind === 'validation') {
        setAuthError(error.message);
      } else {
        setAuthError('Could not sign in right now. Try again shortly.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Crimson Hero Header matching Stitch Reference */}
        <View style={styles.heroHeader}>
          <View style={styles.welcomePill}>
            <View style={styles.welcomeDot} />
            <Text style={styles.welcomePillText}>WELCOME BACK</Text>
          </View>
          <Text style={styles.heroTitle}>EMPLOYEE LOGIN</Text>
        </View>

        <View style={styles.body}>
          {/* Centered Brand + MFP Illustration + Capability Pills */}
          <View style={styles.brandSection}>
            <View style={styles.brandLine}>
              <Text style={styles.brandRed}>SHARP</Text>
              <Text style={styles.brandDark}> digital catalogue</Text>
            </View>
            <Text style={styles.tagline}>SMART SOLUTIONS</Text>

            <View style={styles.illustrationWrap}>
              <MfpIllustration scale={1.65} productKey="cover" />
            </View>

            <View style={styles.featurePills}>
              {['AR Viewer', '3D Catalogue', 'Configurator'].map((label) => (
                <View key={label} style={styles.featurePill}>
                  <View style={styles.featureDot} />
                  <Text style={styles.featurePillText}>{label}</Text>
                </View>
              ))}
            </View>
          </View>

          {isOffline && (
            <Banner
              tone="warning"
              title="Offline"
              message="Connect to the network to sign in. Previously authenticated salespersons can continue offline until their session expires."
            />
          )}

          {!!notice && !authError && (
            <Banner tone="info" title="Session update" message={notice} />
          )}

          {!!authError && (
            <Banner tone="error" title="Sign-in failed" message={authError} />
          )}

          {/* Login Form Card */}
          <View style={styles.formCard}>
            <Text style={styles.label}>EMPLOYEE EMAIL</Text>
            <TextInput
              value={email}
              onChangeText={(text) => { setEmail(text); if (fieldError) setFieldError(''); }}
              placeholder="Enter your employee email"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              editable={!submitting}
              returnKeyType="next"
              accessibilityLabel="Email address"
              style={styles.input}
            />

            <View style={styles.passwordHeader}>
              <Text style={styles.label}>PASSWORD</Text>
              <Pressable
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                <Text style={styles.toggleText}>{showPassword ? 'Hide' : 'Show'}</Text>
              </Pressable>
            </View>
            <TextInput
              value={password}
              onChangeText={(text) => { setPassword(text); if (fieldError) setFieldError(''); }}
              placeholder="Enter your password"
              placeholderTextColor={COLORS.textMuted}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              autoComplete="password"
              editable={!submitting}
              returnKeyType="done"
              onSubmitEditing={handleSignIn}
              accessibilityLabel="Password"
              style={styles.input}
            />

            {!!fieldError && (
              <Text style={styles.fieldError} accessibilityRole="alert">{fieldError}</Text>
            )}

            <Pressable
              onPress={handleSignIn}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="Sign in"
              accessibilityState={{ disabled: submitting, busy: submitting }}
              style={({ pressed }) => [
                styles.primaryBtn,
                submitting && styles.disabledBtn,
                pressed && !submitting && styles.pressed,
              ]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.primaryBtnText}>LOGIN  →</Text>
              )}
            </Pressable>

            <View style={styles.demoWrap}>
              <Text style={styles.demoTitle}>QUICK DEMO CREDENTIALS</Text>
              <View style={styles.demoRow}>
                <Pressable
                  onPress={() => fillDemo(DEMO_SALES_EMAIL, DEMO_SALES_PASS)}
                  disabled={submitting}
                  accessibilityRole="button"
                  accessibilityLabel="Fill demo salesperson credentials"
                  style={({ pressed }) => [styles.demoBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.demoBtnText}>Salesperson</Text>
                </Pressable>
                <Pressable
                  onPress={() => fillDemo(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASS)}
                  disabled={submitting}
                  accessibilityRole="button"
                  accessibilityLabel="Fill demo admin credentials"
                  style={({ pressed }) => [styles.demoBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.demoBtnText}>Demo Admin</Text>
                </Pressable>
              </View>
            </View>
          </View>

          <Text style={styles.footerText}>
            Sharp Digital Product Catalogue · Role & country loaded from server
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  scrollContent: { flexGrow: 1, paddingBottom: SPACING.xxl },
  heroHeader: {
    backgroundColor: COLORS.accent,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    paddingTop: 22,
    paddingBottom: 24,
    paddingHorizontal: SPACING.xl,
    alignItems: 'center',
  },
  welcomePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    marginBottom: 10,
  },
  welcomeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  welcomePillText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  body: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
  },
  brandSection: {
    alignItems: 'center',
    marginBottom: SPACING.md,
  },
  brandLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  brandRed: {
    fontSize: 15,
    fontWeight: '900',
    color: COLORS.accent,
    letterSpacing: 0.6,
  },
  brandDark: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.text,
  },
  tagline: {
    fontSize: 16,
    fontWeight: '900',
    color: COLORS.accent,
    letterSpacing: 0.8,
    marginTop: 4,
  },
  illustrationWrap: {
    height: 136,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  featurePills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 2,
  },
  featurePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  featureDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: COLORS.accent,
  },
  featurePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  formCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    shadowColor: '#111827',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  label: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.textSecondary,
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  passwordHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: SPACING.md,
    marginBottom: 6,
  },
  toggleText: { fontSize: 12, fontWeight: '700', color: COLORS.accent },
  input: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: COLORS.text,
    backgroundColor: COLORS.bg,
  },
  fieldError: { marginTop: SPACING.sm, fontSize: 12, color: COLORS.danger, fontWeight: '600' },
  primaryBtn: {
    marginTop: SPACING.lg,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.pill,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: { opacity: 0.7 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', letterSpacing: 0.7 },
  demoWrap: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    alignItems: 'center',
  },
  demoTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.textMuted,
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  demoRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  demoBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  footerText: {
    marginTop: SPACING.md,
    fontSize: 11,
    color: COLORS.textMuted,
    textAlign: 'center',
  },
  pressed: { opacity: 0.75 },
});
