if (!customElements.get('product-form')) {
  customElements.define(
    'product-form',
    class ProductForm extends HTMLElement {
      constructor() {
        super();

        this.form = this.querySelector('form');
        this.variantIdInput.disabled = false;
        this.form.addEventListener('submit', this.onSubmitHandler.bind(this));
        this.cart = document.querySelector('cart-notification') || document.querySelector('cart-drawer');
        this.submitButton = this.querySelector('[type="submit"]');
        this.submitButtonText = this.submitButton.querySelector('span');

        if (document.querySelector('cart-drawer')) this.submitButton.setAttribute('aria-haspopup', 'dialog');

        this.hideErrors = this.dataset.hideErrors === 'true';

        if (this.shouldShowStitchPopup()) {
          this.applyStitchBlockedState(true);
          if (this.closest('product-info')) {
            const openPopup = () => {
              if (typeof window.openIznikStitchPopup === 'function') {
                window.openIznikStitchPopup(this.submitButton);
              }
            };
            if (typeof window.openIznikStitchPopup === 'function') {
              openPopup();
            } else {
              document.addEventListener('DOMContentLoaded', openPopup, { once: true });
            }
          }
        }
      }

      onSubmitHandler(evt) {
        evt.preventDefault();
        if (this.submitButton.getAttribute('aria-disabled') === 'true') return;

        if (this.shouldShowStitchPopup()) {
          if (typeof window.openIznikStitchPopup === 'function') {
            window.openIznikStitchPopup(this.submitButton);
          }
          return;
        }

        this.handleErrorMessage();

        this.submitButton.setAttribute('aria-disabled', true);
        this.submitButton.classList.add('loading');
        this.querySelector('.loading__spinner').classList.remove('hidden');

        const config = fetchConfig('javascript');
        config.headers['X-Requested-With'] = 'XMLHttpRequest';
        delete config.headers['Content-Type'];

        const formData = new FormData(this.form);
        const addOnVariantIds = formData.getAll('iznik_add_on_id');
        formData.delete('iznik_add_on_id');

        // Generate a shared group ID (timestamp) to link main product with add-ons
        const groupId = addOnVariantIds.length > 0 ? Date.now().toString() : '';
        if (groupId) {
          formData.append('properties[_group_id]', groupId);
        }

        if (this.cart) {
          formData.append(
            'sections',
            this.cart.getSectionsToRender().map((section) => section.id)
          );
          formData.append('sections_url', window.location.pathname);
          this.cart.setActiveElement(document.activeElement);
        }
        config.body = formData;

        let addOnRequest = Promise.resolve();

        if (addOnVariantIds.length > 0) {
          const quantity = parseInt(formData.get('quantity')) || 1;
          // Shopify multi-item add requires JSON body — FormData bracket notation is not supported
          const addOnItems = addOnVariantIds.map((variantId) => ({
            id: parseInt(variantId),
            quantity: quantity,
            properties: {
              _group_id: groupId,
              _is_addon: 'true',
            },
          }));

          const addOnConfig = fetchConfig('javascript');
          addOnConfig.headers['X-Requested-With'] = 'XMLHttpRequest';
          addOnConfig.body = JSON.stringify({ items: addOnItems });

          addOnRequest = fetch(`${routes.cart_add_url}`, addOnConfig)
            .then((response) => response.json())
            .then((response) => {
              if (response.status) {
                throw new Error(response.description || response.message || 'Unable to add the selected add-on.');
              }
            });
        }

        addOnRequest
          .then(() => fetch(`${routes.cart_add_url}`, config))
          .then((response) => response.json())
          .then((response) => {
            if (response.status) {
              publish(PUB_SUB_EVENTS.cartError, {
                source: 'product-form',
                productVariantId: formData.get('id'),
                errors: response.errors || response.description,
                message: response.message,
              });
              this.handleErrorMessage(response.description);

              const soldOutMessage = this.submitButton.querySelector('.sold-out-message');
              if (!soldOutMessage) return;
              this.submitButton.setAttribute('aria-disabled', true);
              this.submitButtonText.classList.add('hidden');
              soldOutMessage.classList.remove('hidden');
              this.error = true;
              return;
            }

            // Buy it now: products are now in cart — redirect straight to checkout
            if (this.form.dataset.buyNow === 'true') {
              delete this.form.dataset.buyNow;
              window.location.href = '/checkout';
              return;
            }

            if (!this.cart) {
              window.location = window.routes.cart_url;
              return;
            }

            const startMarker = CartPerformance.createStartingMarker('add:wait-for-subscribers');
            if (!this.error)
              publish(PUB_SUB_EVENTS.cartUpdate, {
                source: 'product-form',
                productVariantId: formData.get('id'),
                cartData: response,
              }).then(() => {
                CartPerformance.measureFromMarker('add:wait-for-subscribers', startMarker);
              });
            this.error = false;
            const quickAddModal = this.closest('quick-add-modal');
            if (quickAddModal) {
              document.body.addEventListener(
                'modalClosed',
                () => {
                  setTimeout(() => {
                    CartPerformance.measure("add:paint-updated-sections", () => {
                      this.cart.renderContents(response);
                    });
                  });
                },
                { once: true }
              );
              quickAddModal.hide(true);
            } else {
              CartPerformance.measure("add:paint-updated-sections", () => {
                this.cart.renderContents(response);
              });
            }
          })
          .catch((e) => {
            console.error(e);
            this.handleErrorMessage(e.message);
          })
          .finally(() => {
            this.submitButton.classList.remove('loading');
            if (this.cart && this.cart.classList.contains('is-empty')) this.cart.classList.remove('is-empty');
            if (!this.error) this.submitButton.removeAttribute('aria-disabled');
            this.querySelector('.loading__spinner').classList.add('hidden');

            CartPerformance.measureFromEvent("add:user-action", evt);
          });
      }

      handleErrorMessage(errorMessage = false) {
        if (this.hideErrors) return;

        this.errorMessageWrapper =
          this.errorMessageWrapper || this.querySelector('.product-form__error-message-wrapper');
        if (!this.errorMessageWrapper) return;
        this.errorMessage = this.errorMessage || this.errorMessageWrapper.querySelector('.product-form__error-message');

        this.errorMessageWrapper.toggleAttribute('hidden', !errorMessage);

        if (errorMessage) {
          this.errorMessage.textContent = errorMessage;
        }
      }

      toggleSubmitButton(disable = true, text) {
        if (disable) {
          this.submitButton.setAttribute('disabled', 'disabled');
          if (text) this.submitButtonText.textContent = text;
        } else {
          this.submitButton.removeAttribute('disabled');
          this.submitButtonText.textContent = window.variantStrings.addToCart;
        }
      }

      getSelectedVariantTitle() {
        const selectedVariantEl = this.closest('product-info')?.querySelector(
          'variant-selects [data-selected-variant]'
        );
        if (selectedVariantEl) {
          try {
            const selectedVariant = JSON.parse(selectedVariantEl.textContent);
            if (selectedVariant?.title) {
              return String(selectedVariant.title).toLowerCase();
            }
          } catch (e) {
            // Fall back to dataset attribute
          }
        }

        return (this.dataset.selectedVariantTitle || '').toLowerCase();
      }

      shouldShowStitchPopup() {
        if (this.dataset.stitchPopup !== 'true') return false;
        return !this.getSelectedVariantTitle().includes('unstitched');
      }

      applyStitchBlockedState(blocked) {
        if (blocked) {
          this.dataset.stitchBlocked = 'true';
        } else {
          delete this.dataset.stitchBlocked;
        }

        const setControlDisabled = (el, shouldDisable) => {
          if (!el) return;
          if (shouldDisable) {
            if (!el.disabled) {
              el.dataset.stitchDisabled = 'true';
              el.disabled = true;
            }
            el.setAttribute('aria-disabled', 'true');
          } else if (el.dataset.stitchDisabled === 'true') {
            delete el.dataset.stitchDisabled;
            el.disabled = false;
            el.removeAttribute('aria-disabled');
          }
        };

        setControlDisabled(this.submitButton, blocked);

        this.querySelectorAll('.shopify-payment-button button, .shopify-payment-button [role="button"]').forEach((btn) => {
          setControlDisabled(btn, blocked);
        });

        this.querySelectorAll('.iznik-stitched-size-options input, .iznik-stitched-size-options button, .iznik-stitched-size-options select').forEach((el) => {
          setControlDisabled(el, blocked);
        });

        this.querySelectorAll('variant-add-on-products input, variant-add-on-products button, variant-add-on-products select').forEach((el) => {
          setControlDisabled(el, blocked);
        });

        const quantitySelector = (this.closest('product-info') || this).querySelector('.product-form__quantity');
        if (quantitySelector) {
          if (blocked) {
            quantitySelector.dataset.stitchBlocked = 'true';
          } else {
            delete quantitySelector.dataset.stitchBlocked;
          }
          quantitySelector.querySelectorAll('input, button').forEach((el) => {
            setControlDisabled(el, blocked);
          });
        }
      }

      get variantIdInput() {
        return this.form.querySelector('[name=id]');
      }
    }
  );
}
