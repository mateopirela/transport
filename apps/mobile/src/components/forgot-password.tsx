import { mobileAuthCopy as copy, publicSiteOrigin } from '@transport/shared';
import { Linking, StyleSheet, View } from 'react-native';

import { spacing } from '../theme';
import { Button, Footnote } from './ui';

/** The web page that sends the recovery email (Supabase's link or Cognito's code). */
const RECOVERY_PATH = '/recuperar';

/**
 * "¿Olvidaste tu contraseña?" (D49) under the sign-in fields: it opens the
 * recovery of the web, and says what to do to whoever signs in with a phone,
 * who has no email to receive it (D15-E1). The steps inside the app are still
 * to be built (docs/plan-acceso.md, S3). Without the site URL (local
 * development) only the second part shows.
 */
export function ForgotPassword() {
  // Static access so Expo inlines it in the bundle.
  const site = publicSiteOrigin(process.env.EXPO_PUBLIC_SITE_URL);
  return (
    <View style={styles.entry}>
      {site ? (
        <Button
          label={copy.forgotPassword}
          variant="plain"
          onPress={() => void Linking.openURL(`${site}${RECOVERY_PATH}`)}
        />
      ) : null}
      <Footnote>{copy.forgotPasswordByPhone}</Footnote>
    </View>
  );
}

const styles = StyleSheet.create({ entry: { gap: spacing.sm } });
