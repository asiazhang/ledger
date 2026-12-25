<script setup lang="ts">
import { NButton, NTag } from "naive-ui";
import type { Transaction, TransactionPurchase } from "@ledger/types";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import { kindSemanticColor } from "@ledger/theme/semantic-colors";
import { t } from "@ledger/i18n";
import MerchantLink from "@/merchants/MerchantLink.vue";
import SourceLink from "@/transaction/SourceLink.vue";
import AmountCell from "@/transaction/AmountCell.vue";
import {
  kindLabel,
  KIND_TAG_TYPE,
  displayAmountText,
  renderAccountCell,
  renderPurchaseLine,
} from "@/transaction/transaction-columns";
import { TX_SEARCH_HIT_CLASS } from "@/transaction/transaction-cell.css.ts";
import {
  TRANSACTION_CARD_LIST_CLASS,
  TRANSACTION_CARD_CLASS,
  CARD_MENU_CLASS,
} from "./transaction-card-list.css.ts";

const props = defineProps<{
  rows: Transaction[];
  openRowMenu?: (event: MouseEvent, row: Transaction) => void;
  activateRow?: (row: Transaction) => void;
  highlightPurchase?: (item: TransactionPurchase) => boolean;
  isTextMatched?: (text: string) => boolean;
}>();

const reference = useReferenceStore();
const app = useAppStore();

const AccountCell = (cellProps: { row: Transaction }) =>
  renderAccountCell(cellProps.row, { reference, isTextMatched: props.isTextMatched });
AccountCell.props = { row: { type: Object, required: true } };

const PurchaseLine = (cellProps: { item: TransactionPurchase }) =>
  renderPurchaseLine(cellProps.item, {
    highlight: props.highlightPurchase?.(cellProps.item),
  });
PurchaseLine.props = { item: { type: Object, required: true } };

function categoryText(row: Transaction): string {
  return row.category_id ? reference.categoryPath(row.category_id) || "-" : "-";
}

function merchantText(row: Transaction): string | null {
  return row.merchant_id ? (reference.merchantMap.get(row.merchant_id)?.name ?? null) : null;
}

function textHit(text: string | null | undefined): boolean {
  return !!props.isTextMatched && !!text && text !== "-" && props.isTextMatched(text);
}

function hasMeta(row: Transaction): boolean {
  return row.category_id !== null || row.merchant_id !== null;
}

function amountText(row: Transaction): string {
  return displayAmountText(reference, row);
}
function amountColor(row: Transaction): string {
  return kindSemanticColor(row.kind, app.theme);
}

function onCardClick(row: Transaction): void {
  props.activateRow?.(row);
}

function onCardKeydown(event: KeyboardEvent, row: Transaction): void {
  if (event.target !== event.currentTarget) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  props.activateRow?.(row);
}
</script>

<template>
  <div :class="TRANSACTION_CARD_LIST_CLASS">
    <div
      v-for="row in rows"
      :key="row.id"
      :class="TRANSACTION_CARD_CLASS"
      :tabindex="activateRow ? 0 : -1"
      @click="onCardClick(row)"
      @keydown="onCardKeydown($event, row)"
    >
      <div class="transaction-card-main">
        <div v-if="hasMeta(row)" class="transaction-card-title" @click.stop>
          <span
            v-if="row.category_id"
            class="transaction-card-category"
            :class="textHit(categoryText(row)) ? TX_SEARCH_HIT_CLASS : undefined"
            :data-search-hit="textHit(categoryText(row)) ? 'category' : undefined"
            :style="textHit(categoryText(row)) ? { fontWeight: 600 } : undefined"
            >{{ categoryText(row) }}</span
          >
          <span v-if="row.category_id && row.merchant_id" class="transaction-card-join">·</span>
          <span
            v-if="row.merchant_id"
            :class="textHit(merchantText(row)) ? TX_SEARCH_HIT_CLASS : undefined"
            :data-search-hit="textHit(merchantText(row)) ? 'merchant' : undefined"
            :style="textHit(merchantText(row)) ? { fontWeight: 600 } : undefined"
          >
            <MerchantLink :merchant-id="row.merchant_id" />
          </span>
        </div>
        <div v-else class="transaction-card-title" @click.stop>
          <AccountCell :row="row" />
        </div>
        <div class="transaction-card-amount" @click.stop>
          <AmountCell :text="amountText(row)" :color="amountColor(row)" />
        </div>
        <NButton
          v-if="openRowMenu"
          size="tiny"
          quaternary
          :class="CARD_MENU_CLASS"
          class="row-actions-btn touch-hit-area"
          :aria-label="t('transactions.menu.actions')"
          @click.stop="openRowMenu($event, row)"
        >
          ⋯
        </NButton>
      </div>
      <div class="transaction-card-aux">
        <span class="transaction-card-date">{{ row.date }}</span>
        <NTag :type="KIND_TAG_TYPE[row.kind]">{{ kindLabel(reference, row) }}</NTag>
        <template v-if="hasMeta(row)">
          <span class="transaction-card-join">·</span>
          <span class="transaction-card-aux-link" @click.stop>
            <AccountCell :row="row" />
          </span>
        </template>
        <template v-if="row.kind === 'convert' && row.convert">
          <span class="transaction-card-join">·</span>
          <span class="transaction-card-aux-link" @click.stop>
            <SourceLink v-if="row.source" :source="row.source" />
            <span v-if="row.source" class="transaction-card-join">→</span>
            <span class="transaction-card-convert-symbol">{{ row.convert.to_symbol }}</span>
          </span>
        </template>
        <template v-else-if="row.source">
          <span class="transaction-card-join">·</span>
          <span class="transaction-card-aux-link" @click.stop>
            <SourceLink :source="row.source" />
          </span>
        </template>
      </div>
      <div
        v-if="row.note"
        class="transaction-card-note"
        :class="textHit(row.note) ? TX_SEARCH_HIT_CLASS : undefined"
        :data-search-hit="textHit(row.note) ? 'note' : undefined"
        :style="textHit(row.note) ? { fontWeight: 600 } : undefined"
      >
        {{ row.note }}
      </div>
      <template v-if="row.purchases.length > 0">
        <div
          v-for="(item, i) in row.purchases"
          :key="i"
          class="transaction-card-row transaction-card-purchase"
        >
          <PurchaseLine :item="item" />
        </div>
      </template>
    </div>
  </div>
</template>
