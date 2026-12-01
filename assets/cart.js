class CartRemoveButton extends HTMLElement {
  constructor() {
    super();

    this.addEventListener('click', (event) => {
      event.preventDefault();
      const cartItems = this.closest('cart-items') || this.closest('cart-drawer-items');
      const lineIndex = parseInt(this.dataset.index);
      const groupId = this.dataset.groupId;
      const isAddon = this.dataset.isAddon === 'true';

        if (groupId && !isAddon) {
          // Remove all items with the same group ID (main + add-ons)
          cartItems.removeGroupedItems(groupId, lineIndex, event);
        } else {
          cartItems.updateQuantity(lineIndex, 0, event);
        }
      });
  }
}

customElements.define('cart-remove-button', CartRemoveButton);

class CartItems extends HTMLElement {
  constructor() {
    super();
    this.lineItemStatusElement =
      document.getElementById('shopping-cart-line-item-status') || document.getElementById('CartDrawer-LineItemStatus');

    const debouncedOnChange = debounce((event) => {
      this.onChange(event);
    }, ON_CHANGE_DEBOUNCE_TIMER);

    this.addEventListener('change', debouncedOnChange.bind(this));
  }

  cartUpdateUnsubscriber = undefined;

  connectedCallback() {
    this.cartUpdateUnsubscriber = subscribe(PUB_SUB_EVENTS.cartUpdate, (event) => {
      if (event.source === 'cart-items') {
        return;
      }
      return this.onCartUpdate();
    });
    // Defer orphan cleanup to avoid blocking initialization
    setTimeout(() => this.cleanOrphanAddons(), 500);
  }

  disconnectedCallback() {
    if (this.cartUpdateUnsubscriber) {
      this.cartUpdateUnsubscriber();
    }
  }

  resetQuantityInput(id) {
    const input = this.querySelector(`#Quantity-${id}`);
    input.value = input.getAttribute('value');
    this.isEnterPressed = false;
  }

  setValidity(event, index, message) {
    event.target.setCustomValidity(message);
    event.target.reportValidity();
    this.resetQuantityInput(index);
    event.target.select();
  }

  validateQuantity(event) {
    const inputValue = parseInt(event.target.value);
    const index = event.target.dataset.index;
    let message = '';

    if (inputValue < event.target.dataset.min) {
      message = window.quickOrderListStrings.min_error.replace('[min]', event.target.dataset.min);
    } else if (inputValue > parseInt(event.target.max)) {
      message = window.quickOrderListStrings.max_error.replace('[max]', event.target.max);
    } else if (inputValue % parseInt(event.target.step) !== 0) {
      message = window.quickOrderListStrings.step_error.replace('[step]', event.target.step);
    }

    if (message) {
      this.setValidity(event, index, message);
    } else {
      event.target.setCustomValidity('');
      event.target.reportValidity();
      this.updateQuantity(
        index,
        inputValue,
        event,
        document.activeElement.getAttribute('name'),
        event.target.dataset.quantityVariantId
      );
    }
  }

  onChange(event) {
    this.validateQuantity(event);
  }

  onCartUpdate() {
    if (this.tagName === 'CART-DRAWER-ITEMS') {
      return fetch(`${routes.cart_url}?section_id=cart-drawer`)
        .then((response) => response.text())
        .then((responseText) => {
          const html = new DOMParser().parseFromString(responseText, 'text/html');
          const selectors = ['cart-drawer-items', '.cart-drawer__footer'];
          for (const selector of selectors) {
            const targetElement = document.querySelector(selector);
            const sourceElement = html.querySelector(selector);
            if (targetElement && sourceElement) {
              targetElement.replaceWith(sourceElement);
            }
          }
        })
        .catch((e) => {
          console.error(e);
        });
    } else {
      return fetch(`${routes.cart_url}?section_id=main-cart-items`)
        .then((response) => response.text())
        .then((responseText) => {
          const html = new DOMParser().parseFromString(responseText, 'text/html');
          const sourceQty = html.querySelector('cart-items');
          this.innerHTML = sourceQty.innerHTML;
        })
        .catch((e) => {
          console.error(e);
        });
    }
  }

  getSectionsToRender() {
    return [
      {
        id: 'main-cart-items',
        section: document.getElementById('main-cart-items')?.dataset?.id || 'main-cart-items',
        selector: '.js-contents',
      },
      {
        id: 'cart-icon-bubble',
        section: 'cart-icon-bubble',
        selector: '.shopify-section',
      },
      {
        id: 'cart-live-region-text',
        section: 'cart-live-region-text',
        selector: '.shopify-section',
      },
      {
        id: 'main-cart-footer',
        section: document.getElementById('main-cart-footer')?.dataset?.id || 'main-cart-footer',
        selector: '.js-contents',
      },
    ];
  }

  isAddonItem(item) {
    if (!item) return false;
    if (item.properties) {
      if (item.properties._is_addon === 'true' || item.properties._is_addon === true || item.properties._is_addon === '1') {
        return true;
      }
    }
    const handle = item.handle || '';
    const ADDON_HANDLES = [
      'full-sleeves-lining-1200',
      'lining-5-yard-4000-copy',
      'lining-5-yard',
      'lining-7-yard',
      'lining-6-yard',
      'lining-2-5-yard'
    ];
    if (ADDON_HANDLES.includes(handle) || handle.includes('lining-') || handle.includes('sleeves-lining')) {
      return true;
    }
    return false;
  }

  getOrphanAddonUpdates(cartData) {
    const items = cartData?.items || [];
    if (!items.length) return null;

    const parentItems = items.filter((item) => !this.isAddonItem(item) && item.quantity > 0);
    const addonItems = items.filter((item) => this.isAddonItem(item) && item.quantity > 0);

    if (!addonItems.length) return null;

    const updates = {};
    let needsUpdate = false;

    // Case 1: If there are NO parent products in the cart, remove all add-on products
    if (parentItems.length === 0) {
      addonItems.forEach((item) => {
        updates[item.key] = 0;
        needsUpdate = true;
      });
      return needsUpdate ? updates : null;
    }

    // Case 2: Parent products exist. Check if each add-on's relative parent exists.
    const parentGroupIds = new Set(
      parentItems
        .filter((item) => item.properties && item.properties._group_id)
        .map((item) => String(item.properties._group_id))
    );

    addonItems.forEach((addon) => {
      const groupId = addon.properties && addon.properties._group_id ? String(addon.properties._group_id) : null;
      if (groupId) {
        // Has a group ID, but the relative parent is no longer in the cart
        if (!parentGroupIds.has(groupId)) {
          updates[addon.key] = 0;
          needsUpdate = true;
        }
      } else {
        // Add-on has no group ID, and no unassigned parent exists
        const hasUnassignedParent = parentItems.some((item) => !item.properties || !item.properties._group_id);
        if (!hasUnassignedParent) {
          updates[addon.key] = 0;
          needsUpdate = true;
        }
      }
    });

    return needsUpdate ? updates : null;
  }

  async cleanOrphanAddons() {
    if (this._cleaningOrphans) return;
    try {
      const cartData = await (await fetch(`${routes.cart_url}.js`)).json();
      const updates = this.getOrphanAddonUpdates(cartData);

      if (!updates || Object.keys(updates).length === 0) return;

      this._cleaningOrphans = true;

      // Use cart-drawer sections if we're in the drawer, otherwise use page sections
      let sections;
      try {
        sections = this.getSectionsToRender().map((section) => section.section);
      } catch (e) {
        sections = ['cart-drawer', 'cart-icon-bubble'];
      }

      const body = JSON.stringify({
        updates,
        sections,
        sections_url: window.location.pathname,
      });

      const response = await fetch(`${routes.cart_update_url}`, { ...fetchConfig(), body });
      const newState = await response.json();

      this.classList.toggle('is-empty', newState.item_count === 0);
      const cartDrawerWrapper = document.querySelector('cart-drawer');
      const cartFooter = document.getElementById('main-cart-footer');

      if (cartFooter) cartFooter.classList.toggle('is-empty', newState.item_count === 0);
      if (cartDrawerWrapper) cartDrawerWrapper.classList.toggle('is-empty', newState.item_count === 0);

      try {
        this.getSectionsToRender().forEach((section) => {
          const elementToReplace =
            document.getElementById(section.id)?.querySelector(section.selector) ||
            document.getElementById(section.id);
          if (elementToReplace && newState.sections && newState.sections[section.section]) {
            elementToReplace.innerHTML = this.getSectionInnerHTML(
              newState.sections[section.section],
              section.selector
            );
          }
        });
      } catch (e) {
        // If section rendering fails, trigger a full cart update instead
        console.warn('Orphan cleanup: section re-render failed, triggering full update');
      }

      publish(PUB_SUB_EVENTS.cartUpdate, { source: 'cart-items', cartData: newState });
    } catch (e) {
      console.error('Error cleaning orphan add-ons:', e);
    } finally {
      this._cleaningOrphans = false;
    }
  }

  async removeGroupedItems(groupId, triggerLine, event) {
    this.enableLoading(triggerLine);

    try {
      // Fetch the current cart to find all items with the matching group ID
      const cartResponse = await fetch(`${routes.cart_url}.js`);
      const cartData = await cartResponse.json();

      // Build updates: set quantity to 0 for all items with matching _group_id
      const updates = {};
      cartData.items.forEach((item) => {
        if (item.properties && item.properties._group_id === groupId) {
          updates[item.key] = 0;
        }
      });

      // Also clean up any other add-ons that would become orphaned
      const simulatedItems = cartData.items.map((item) => {
        if (updates[item.key] === 0) return { ...item, quantity: 0 };
        return item;
      });
      const additionalUpdates = this.getOrphanAddonUpdates({ items: simulatedItems });
      if (additionalUpdates) {
        Object.assign(updates, additionalUpdates);
      }

      // Send a single update request to remove all grouped items
      const body = JSON.stringify({
        updates,
        sections: this.getSectionsToRender().map((section) => section.section),
        sections_url: window.location.pathname,
      });

      const response = await fetch(`${routes.cart_update_url}`, { ...fetchConfig(), body });
      const parsedState = await response.json();

      this.classList.toggle('is-empty', parsedState.item_count === 0);
      const cartDrawerWrapper = document.querySelector('cart-drawer');
      const cartFooter = document.getElementById('main-cart-footer');

      if (cartFooter) cartFooter.classList.toggle('is-empty', parsedState.item_count === 0);
      if (cartDrawerWrapper) cartDrawerWrapper.classList.toggle('is-empty', parsedState.item_count === 0);

      this.getSectionsToRender().forEach((section) => {
        const elementToReplace =
          document.getElementById(section.id)?.querySelector(section.selector) ||
          document.getElementById(section.id);
        if (elementToReplace && parsedState.sections && parsedState.sections[section.section]) {
          elementToReplace.innerHTML = this.getSectionInnerHTML(
            parsedState.sections[section.section],
            section.selector
          );
        }
      });

      publish(PUB_SUB_EVENTS.cartUpdate, { source: 'cart-items', cartData: parsedState });
    } catch (e) {
      console.error(e);
      const errors = document.getElementById('cart-errors') || document.getElementById('CartDrawer-CartErrors');
      if (errors) errors.textContent = window.cartStrings.error;
    } finally {
      this.disableLoading(triggerLine);
    }
  }

  updateQuantity(line, quantity, event, name, variantId) {
    const eventTarget = event.currentTarget instanceof CartRemoveButton ? 'clear' : 'change';
    const cartPerformanceUpdateMarker = CartPerformance.createStartingMarker(`${eventTarget}:user-action`);

    this.enableLoading(line);

    const body = JSON.stringify({
      line,
      quantity,
      sections: this.getSectionsToRender().map((section) => section.section),
      sections_url: window.location.pathname,
    });

    fetch(`${routes.cart_change_url}`, { ...fetchConfig(), ...{ body } })
      .then((response) => {
        return response.text();
      })
      .then((state) => {
        const parsedState = JSON.parse(state);

        CartPerformance.measure(`${eventTarget}:paint-updated-sections`, () => {
          const quantityElement =
            document.getElementById(`Quantity-${line}`) || document.getElementById(`Drawer-quantity-${line}`);
          const items = document.querySelectorAll('.cart-item');

          if (parsedState.errors) {
            quantityElement.value = quantityElement.getAttribute('value');
            this.updateLiveRegions(line, parsedState.errors);
            return;
          }

          this.classList.toggle('is-empty', parsedState.item_count === 0);
          const cartDrawerWrapper = document.querySelector('cart-drawer');
          const cartFooter = document.getElementById('main-cart-footer');

          if (cartFooter) cartFooter.classList.toggle('is-empty', parsedState.item_count === 0);
          if (cartDrawerWrapper) cartDrawerWrapper.classList.toggle('is-empty', parsedState.item_count === 0);

          this.getSectionsToRender().forEach((section) => {
            const el = document.getElementById(section.id);
            if (!el) return;
            const elementToReplace = (section.selector ? el.querySelector(section.selector) : null) || el;
            const sectionHtml = parsedState.sections?.[section.section];
            if (elementToReplace && sectionHtml) {
              elementToReplace.innerHTML = this.getSectionInnerHTML(sectionHtml, section.selector);
            }
          });
          const updatedValue = parsedState.items[line - 1] ? parsedState.items[line - 1].quantity : undefined;
          let message = '';
          if (items.length === parsedState.items.length && updatedValue !== parseInt(quantityElement.value)) {
            if (typeof updatedValue === 'undefined') {
              message = window.cartStrings.error;
            } else {
              message = window.cartStrings.quantityError.replace('[quantity]', updatedValue);
            }
          }
          this.updateLiveRegions(line, message);

          const lineItem =
            document.getElementById(`CartItem-${line}`) || document.getElementById(`CartDrawer-Item-${line}`);
          if (lineItem && lineItem.querySelector(`[name="${name}"]`)) {
            cartDrawerWrapper
              ? trapFocus(cartDrawerWrapper, lineItem.querySelector(`[name="${name}"]`))
              : lineItem.querySelector(`[name="${name}"]`).focus();
          } else if (parsedState.item_count === 0 && cartDrawerWrapper) {
            trapFocus(cartDrawerWrapper.querySelector('.drawer__inner-empty'), cartDrawerWrapper.querySelector('a'));
          } else if (document.querySelector('.cart-item') && cartDrawerWrapper) {
            trapFocus(cartDrawerWrapper, document.querySelector('.cart-item__name'));
          }
        });

        publish(PUB_SUB_EVENTS.cartUpdate, { source: 'cart-items', cartData: parsedState, variantId: variantId });
        // Defer orphan cleanup so it fetches fresh cart data
        setTimeout(() => this.cleanOrphanAddons(), 300);
      })
      .catch(() => {
        this.querySelectorAll('.loading__spinner').forEach((overlay) => overlay.classList.add('hidden'));
        const errors = document.getElementById('cart-errors') || document.getElementById('CartDrawer-CartErrors');
        errors.textContent = window.cartStrings.error;
      })
      .finally(() => {
        this.disableLoading(line);
        CartPerformance.measureFromMarker(`${eventTarget}:user-action`, cartPerformanceUpdateMarker);
      });
  }

  updateLiveRegions(line, message) {
    const lineItemError =
      document.getElementById(`Line-item-error-${line}`) || document.getElementById(`CartDrawer-LineItemError-${line}`);
    if (lineItemError) lineItemError.querySelector('.cart-item__error-text').textContent = message;

    this.lineItemStatusElement.setAttribute('aria-hidden', true);

    const cartStatus =
      document.getElementById('cart-live-region-text') || document.getElementById('CartDrawer-LiveRegionText');
    cartStatus.setAttribute('aria-hidden', false);

    setTimeout(() => {
      cartStatus.setAttribute('aria-hidden', true);
    }, 1000);
  }

  getSectionInnerHTML(html, selector) {
    return new DOMParser().parseFromString(html, 'text/html').querySelector(selector).innerHTML;
  }

  enableLoading(line) {
    const mainCartItems = document.getElementById('main-cart-items') || document.getElementById('CartDrawer-CartItems');
    mainCartItems.classList.add('cart__items--disabled');

    const cartItemElements = this.querySelectorAll(`#CartItem-${line} .loading__spinner`);
    const cartDrawerItemElements = this.querySelectorAll(`#CartDrawer-Item-${line} .loading__spinner`);

    [...cartItemElements, ...cartDrawerItemElements].forEach((overlay) => overlay.classList.remove('hidden'));

    document.activeElement.blur();
    this.lineItemStatusElement.setAttribute('aria-hidden', false);
  }

  disableLoading(line) {
    const mainCartItems = document.getElementById('main-cart-items') || document.getElementById('CartDrawer-CartItems');
    mainCartItems.classList.remove('cart__items--disabled');

    const cartItemElements = this.querySelectorAll(`#CartItem-${line} .loading__spinner`);
    const cartDrawerItemElements = this.querySelectorAll(`#CartDrawer-Item-${line} .loading__spinner`);

    cartItemElements.forEach((overlay) => overlay.classList.add('hidden'));
    cartDrawerItemElements.forEach((overlay) => overlay.classList.add('hidden'));
  }
}

customElements.define('cart-items', CartItems);

if (!customElements.get('cart-note')) {
  customElements.define(
    'cart-note',
    class CartNote extends HTMLElement {
      constructor() {
        super();

        this.addEventListener(
          'input',
          debounce((event) => {
            const body = JSON.stringify({ note: event.target.value });
            fetch(`${routes.cart_update_url}`, { ...fetchConfig(), ...{ body } }).then(() =>
              CartPerformance.measureFromEvent('note-update:user-action', event)
            );
          }, ON_CHANGE_DEBOUNCE_TIMER)
        );
      }
    }
  );
}
