<script lang="ts">
  import Hr from './Hr.svelte'
  import ModelItem from './ModelItem.svelte'
</script>

<div class="grid grid-cols-2 w-full justify-between gap-1.5 text-sm">
  <ModelItem id="deepseek-flash" name="deepseek-flash" title="🐳 DeepSeek V4.1 Flash" />
  <ModelItem id="k3.1-pro" name="Kimi-K3.1-Pro" title="🌘 月之暗面十月最新" />
  <ModelItem id="mimo-v2.6-pro" name="mimo-v2.6-pro" title="🧠 小米旗舰开源模型" />
  <ModelItem id="mimo-v2.6-flash" name="mimo-v2.6-flash" title="⚡ 小米轻量开源模型" />
  <Hr text="OpenRouter 免费模型" />
  <ModelItem id="stealth/tinsel-alpha" name="tinsel-alpha" />
  <ModelItem id="particle-ai/particle-1:free" name="particle-1" />
  <ModelItem id="nvidia/nemotron-3.5-super-vl:free" name="Nemotron-3.5-VL" />
  <ModelItem id="nvidia/nemotron-3-ultra-550b-a55b:free" name="Nemotron-3-Ultra" />
  <ModelItem id="recursive/flint-v1.1:free" name="flint-v1.1" />
</div>
