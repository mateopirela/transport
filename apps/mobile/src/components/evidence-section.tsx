import {
  appLoadPhotoCopy,
  formatDateTime,
  missingPhotos,
  operatorEvidenceCopy as copy,
  receiverFormSchema,
  type GatedEvidenceStage,
} from '@transport/shared';
import { useImperativeHandle, useState, type Ref } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { isLoadPhotoNext } from '../lib/evidence-queue';
import { validateForm, type FieldErrors } from '../lib/forms';
import { iconSize, lookOf, shape, spacing, useTheme, type Look } from '../theme';
import { Icon } from './icons';
import type { FormHandle } from './trip-forms';
import { Button, FieldCell, Footnote, Group, Pill, SectionHeader, TextCell } from './ui';

/** A photo of a stage: on the server, or still on the phone (with its thumbnail). */
export interface EvidenceItem {
  key: string;
  capturedAt: string;
  uri: string | null;
  pending: boolean;
}

/** Photos in a row of the grid. */
const COLUMNS = 3;

/**
 * Photos of a stage (B23): what to photograph, how many the minimum asks for
 * as a pill, the photos in a grid of three (one still on the phone carries an
 * amber "Por subir"), and the camera button. The first one of the pickup is
 * the "Foto de la carga" (D59): the button and its photo say so.
 */
export function EvidenceSection({
  stage,
  minimum,
  items,
  busy,
  disabled,
  onCapture,
}: {
  stage: GatedEvidenceStage;
  minimum: number;
  items: readonly EvidenceItem[];
  busy: boolean;
  disabled: boolean;
  onCapture: () => void;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const [width, setWidth] = useState(0);
  const missing = missingPhotos(minimum, items.length);
  const loadPhotoNext = isLoadPhotoNext(stage, items.length);
  // The earliest of the pickup, wherever it is (the phone's come last in the list).
  const loadPhotoKey =
    stage === 'pickup'
      ? items.reduce<EvidenceItem | null>(
          (first, item) =>
            first && Date.parse(first.capturedAt) <= Date.parse(item.capturedAt) ? first : item,
          null,
        )?.key
      : undefined;
  const nameOf = (item: EvidenceItem) => {
    const taken = copy.takenAt(formatDateTime(item.capturedAt));
    return item.key === loadPhotoKey ? `${appLoadPhotoCopy.title}. ${taken}` : taken;
  };
  const tile = width > 0 ? (width - spacing.sm * (COLUMNS - 1)) / COLUMNS : 0;
  return (
    <View style={styles.section}>
      <SectionHeader title={copy.title[stage]} />
      <Pill
        label={copy.progress(items.length, minimum)}
        tone={missing > 0 ? 'attention' : 'done'}
      />
      <Group>
        <TextCell tone="dim">{loadPhotoNext ? appLoadPhotoCopy.help : copy.help[stage]}</TextCell>
        {items.length > 0 ? (
          <View style={styles.gridCell}>
            <View style={styles.grid} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
              {tile > 0
                ? items.map((item) => (
                    <View key={item.key} style={[styles.tile, { width: tile }]}>
                      {item.uri ? (
                        <Image
                          source={{ uri: item.uri }}
                          style={[styles.thumb, { height: tile }]}
                          accessibilityLabel={nameOf(item)}
                        />
                      ) : (
                        <View
                          accessible
                          accessibilityLabel={nameOf(item)}
                          style={[styles.thumb, styles.thumbEmpty, { height: tile }]}
                        >
                          <Icon name="image" size={iconSize.regular} color={colors.textDim} />
                        </View>
                      )}
                      {item.key === loadPhotoKey ? (
                        <Text style={styles.name} numberOfLines={2}>
                          {appLoadPhotoCopy.title}
                        </Text>
                      ) : null}
                      <Text style={styles.caption} numberOfLines={1}>
                        {formatDateTime(item.capturedAt)}
                      </Text>
                      {item.pending ? <Pill label={copy.pendingTag} tone="pending" /> : null}
                    </View>
                  ))
                : null}
            </View>
          </View>
        ) : null}
      </Group>
      <Button
        label={loadPhotoNext ? appLoadPhotoCopy.take : copy.take}
        icon="camera"
        variant="secondary"
        onPress={onCapture}
        loading={busy}
        disabled={disabled}
      />
      <Footnote>{copy.cameraOnly}</Footnote>
    </View>
  );
}

/**
 * "Quién recibe": the name of whoever receives the cargo at the destination.
 * The screen sends it through `ref` ("Finalizar viaje" in the bar in transit):
 * `submit` returns the name once it is valid. `onDone` is the keyboard's done
 * key: with the keyboard up, the bar is out of reach.
 */
export function ReceiverFields({
  ref,
  onDone,
}: {
  ref?: Ref<FormHandle<string>>;
  onDone: () => void;
}) {
  const styles = STYLES[useTheme().theme];
  const [receivedBy, setReceivedBy] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});

  useImperativeHandle(ref, () => ({
    submit: () => {
      const parsed = validateForm(receiverFormSchema, { receivedBy });
      if (!parsed.ok) {
        setErrors(parsed.errors);
        return null;
      }
      setErrors({});
      return parsed.data.receivedBy;
    },
  }));

  return (
    <View style={styles.section}>
      <SectionHeader title={copy.receiverTitle} />
      <Group>
        <FieldCell
          label={copy.receiverName}
          value={receivedBy}
          onChangeText={setReceivedBy}
          error={errors.receivedBy}
          autoCapitalize="words"
          autoComplete="off"
          maxLength={200}
          returnKeyType="done"
          onSubmitEditing={onDone}
        />
      </Group>
      <Footnote>{copy.receiverHelp}</Footnote>
    </View>
  );
}

function makeStyles({ colors, type }: Look) {
  return StyleSheet.create({
    section: { gap: spacing.sm + spacing.xs },
    gridCell: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    tile: { gap: spacing.xs },
    thumb: { width: '100%', borderRadius: shape.photo, backgroundColor: colors.surfaceHigh },
    thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
    name: { ...type.caption, color: colors.text },
    caption: { ...type.caption, ...type.num },
  });
}

const STYLES = { light: makeStyles(lookOf('light')), dark: makeStyles(lookOf('dark')) };
