// One question card in full, as a sheet over the chat: answer it and the sheet closes.
import { router, useLocalSearchParams } from 'expo-router'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { Reply } from '@/net/types'
import { useClique, useDerived } from '@/state/hooks'
import { AskCard, AskSummary, askVerb } from '@/ui/ask'
import { Wash } from '@/ui/surface'
import { Creature } from '@/ui/creature'
import { someone } from '@/ui/feed'
import { ago, displayName } from '@/ui/format'
import { Button } from '@/ui/parts'
import { offlineText } from '@/ui/topbar'
import { useTheme } from '@/ui/theme'

export default function AskSheet() {
  const t = useTheme()
  const { id } = useLocalSearchParams<{ id: string }>()
  const { client, state, link } = useClique()
  const d = useDerived(state)
  const { height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const e = state?.feed.find((x) => x.id === id)
  if (!e || !client) {
    return (
      <View style={[styles.gone, { backgroundColor: t.bg }]}>
        <Text style={[styles.when, { color: t.fg2 }]}>That question isn't here any more.</Text>
      </View>
    )
  }
  const a = someone(e.from, d.byName)
  const offline = link.status === 'offline' ? offlineText(link, client.macName) : ''
  const answer = async (cardId: string, reply: Reply) => {
    await client.answer(cardId, reply)
    setTimeout(() => router.canGoBack() && router.back(), 450)
  }
  return (
    // The sheet fits what it holds (fitToContents measures this view): as tall as the card, up to most of the screen,
    // and a long card (a big plan) scrolls inside it.
    <KeyboardAwareScrollView style={{ backgroundColor: t.bg, flexGrow: 0, maxHeight: height - insets.top - 24 }} contentContainerStyle={[styles.content, { paddingBottom: 20 }]} bottomOffset={20} keyboardShouldPersistTaps="handled">
      <Wash height={260} />
      <View style={styles.head}>
        <Creature agent={a} size={84} mood="still" />
        <Text style={[styles.who, { color: t.brandInk }]}>{displayName(e.from).base} {askVerb(e)}</Text>
        <Text style={[styles.when, { color: t.fg2 }]}>{ago(e.ts) === 'just now' ? 'just now' : `${ago(e.ts)} ago`}</Text>
      </View>
      {e.answer ? (
        <View style={styles.done}>
          <AskSummary t={t} e={e} />
          <Button t={t} title="Close" onPress={() => router.back()} />
        </View>
      ) : (
        <AskCard t={t} e={e} onAnswer={answer} disabled={offline ? `Answering waits until ${client.macName} is back` : null} />
      )}
    </KeyboardAwareScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: 18, paddingTop: 26, gap: 18 },
  gone: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  head: { alignItems: 'center', gap: 4 },
  who: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  when: { fontSize: 13 },
  done: { gap: 16 },
})
